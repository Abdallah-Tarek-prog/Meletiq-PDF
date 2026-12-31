// The pages really read in one document, for Alt+Left (back) and Alt+Right (forward). A page joins the
// trail once it has been on screen for five seconds without a break, so pages passed on the way do not.

/** How long a page is on screen, without a break, before it counts as read. */
export const READ_MS = 5000;
const MAX_VISITS = 100;

/** A page, and how far down it the view was, in page points so another zoom still finds the place. */
export interface Visit { id: string; offset: number }

export class VisitTrail {
  /** Oldest first. Each page is here once. A deleted page stays, so undoing the delete brings it back. */
  list: Visit[] = [];
  /** The visit the reader is at. The ones after it are the way forward. */
  at = -1;

  constructor(private has: (id: string) => boolean) {}

  /** A page has been read. */
  read(id: string, offset: number) {
    const next = this.find(this.at + 1, 1);
    if (next >= 0 && this.list[next].id === id) this.at = next;
    if (this.list[this.at]?.id === id) { this.list[this.at].offset = offset; return; }
    // Reading another page starts a new way forward from here.
    this.list = this.list.slice(0, this.at + 1).filter(v => v.id !== id);
    this.list.push({ id, offset });
    if (this.list.length > MAX_VISITS) this.list.shift();
    this.at = this.list.length - 1;
  }

  /** The view is about to jump away, so coming back returns to exactly here. */
  leave(id: string, offset: number) {
    const v = this.list[this.at];
    if (v?.id === id) v.offset = offset;
  }

  /** The page to go back to, and moves there. A page not read yet goes back to the last one that was. */
  back(from: string | null): Visit | null { return this.go(this.find(this.list[this.at]?.id === from ? this.at - 1 : this.at, -1, from)); }
  forward(from: string | null): Visit | null { return this.go(this.find(this.at + 1, 1, from)); }

  private go(i: number): Visit | null {
    if (i < 0) return null;
    this.at = i;
    return this.list[i];
  }

  /** The first visit from here on whose page is still in the document and is not the one on screen. */
  private find(i: number, step: 1 | -1, not: string | null = null): number {
    for (; i >= 0 && i < this.list.length; i += step) if (this.list[i].id !== not && this.has(this.list[i].id)) return i;
    return -1;
  }
}

/** Times the page on screen. One timeout per page shown, and nothing runs in between. */
export class ReadClock {
  private trail: VisitTrail | null = null;
  private id: string | null = null;
  private timer = 0;

  constructor(private done: (trail: VisitTrail, id: string) => void) {}

  /** What is on screen now: a page of a document, or nothing. Starts again only when that changes. */
  see(trail: VisitTrail | null, id: string | null) {
    if (!id) trail = null;
    if (!trail) id = null;
    if (trail === this.trail && id === this.id) return;
    clearTimeout(this.timer);
    this.trail = trail; this.id = id;
    if (trail && id) this.timer = setTimeout(() => this.done(trail, id), READ_MS) as unknown as number;
  }
}
