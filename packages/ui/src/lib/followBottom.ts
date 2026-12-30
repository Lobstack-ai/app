/*
 * Follow the bottom of a conversation only while the reader is there (UX 3).
 *
 * "Pinned" means within PIN_PX of the bottom. While pinned, anything that
 * makes the list taller -- a streaming reply, a run's trace, an approval card
 * landing under it -- keeps the newest line in view. Scrolled up to re-read,
 * nothing moves: new work below raises a "New reply" pill instead, and the
 * pill (or scrolling back down) pins again. Sending a message always pins:
 * the person just asked, so the answer is what they want to see.
 *
 * Written against the three numbers it needs rather than an element, so the
 * rules can be tested without a DOM.
 */

/** Close enough to the bottom to count as reading the newest line. */
export const PIN_PX = 80;

export interface ScrollBox {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export function distanceFromBottom(box: ScrollBox): number {
  return Math.max(0, box.scrollHeight - box.clientHeight - box.scrollTop);
}

export function isPinned(box: ScrollBox, px = PIN_PX): boolean {
  return distanceFromBottom(box) <= px;
}

export class BottomFollow {
  #pinned = true;
  #unseen = false;

  constructor(
    private readonly box: ScrollBox,
    /** Called when the "New reply" pill should appear or go. */
    private readonly onUnseen: (unseen: boolean) => void = () => undefined,
  ) {}

  get pinned(): boolean {
    return this.#pinned;
  }

  get unseen(): boolean {
    return this.#unseen;
  }

  #setUnseen(v: boolean): void {
    if (v === this.#unseen) return;
    this.#unseen = v;
    this.onUnseen(v);
  }

  /** The reader scrolled (or a scroll we made landed): are they at the bottom? */
  scrolled(): void {
    this.#pinned = isPinned(this.box);
    if (this.#pinned) this.#setUnseen(false);
  }

  /** The content or the viewport changed size. */
  resized(): void {
    if (this.#pinned) this.box.scrollTop = this.box.scrollHeight;
  }

  /**
   * Something new arrived below: a reply started, or one grew. Pinned, the
   * resize that follows keeps it in view; scrolled up, say so.
   */
  arrived(): void {
    if (!this.#pinned) this.#setUnseen(true);
  }

  /** The person sent a message, opened a thread, or pressed the pill. */
  pin(): void {
    this.#pinned = true;
    this.#setUnseen(false);
    this.box.scrollTop = this.box.scrollHeight;
  }

  /** Something else asked for a place higher up (a search result, a link). */
  release(): void {
    this.#pinned = false;
  }
}
