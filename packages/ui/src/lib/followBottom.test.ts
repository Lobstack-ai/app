import { describe, expect, it } from 'vitest';
import { BottomFollow, PIN_PX, isPinned, type ScrollBox } from './followBottom.js';

/** A scroller: 500px of viewport over `height` of content; scrollTop clamps, as a browser's does. */
function box(height: number, top = 0): ScrollBox & { height: number } {
  let t = 0;
  const b = {
    height,
    clientHeight: 500,
    get scrollHeight() {
      return Math.max(b.height, 500);
    },
    get scrollTop() {
      return t;
    },
    set scrollTop(v: number) {
      t = Math.max(0, Math.min(v, b.scrollHeight - b.clientHeight));
    },
  };
  b.scrollTop = top;
  return b as ScrollBox & { height: number };
}

const bottomOf = (b: ScrollBox): number => b.scrollHeight - b.clientHeight;

describe('follow the bottom only when pinned (UX 3)', () => {
  it('counts within ~80px of the bottom as pinned', () => {
    expect(isPinned(box(2000, 1500))).toBe(true);
    expect(isPinned(box(2000, 1500 - PIN_PX))).toBe(true);
    expect(isPinned(box(2000, 1500 - PIN_PX - 1))).toBe(false);
  });

  it('follows a growing reply while pinned', () => {
    const b = box(2000);
    const f = new BottomFollow(b);
    f.pin();
    expect(b.scrollTop).toBe(bottomOf(b));
    b.height += 240; // a streamed paragraph
    f.resized();
    expect(b.scrollTop).toBe(bottomOf(b));
  });

  it('stays put when the reader has scrolled up, and raises the pill', () => {
    const b = box(2000);
    const pills: boolean[] = [];
    const f = new BottomFollow(b, (v) => pills.push(v));
    f.pin();
    b.scrollTop = 600; // reading something further up
    f.scrolled();
    expect(f.pinned).toBe(false);
    f.arrived();
    b.height += 400;
    f.resized();
    expect(b.scrollTop).toBe(600);
    expect(f.unseen).toBe(true);
    expect(pills).toEqual([true]);
  });

  it('the pill, or scrolling back down, pins again and clears it', () => {
    const b = box(2000);
    const pills: boolean[] = [];
    const f = new BottomFollow(b, (v) => pills.push(v));
    b.scrollTop = 100;
    f.scrolled();
    f.arrived();
    f.pin();
    expect(b.scrollTop).toBe(bottomOf(b));
    expect(f.unseen).toBe(false);
    b.scrollTop = 100;
    f.scrolled();
    f.arrived();
    b.scrollTop = bottomOf(b) - 20;
    f.scrolled();
    expect(f.pinned).toBe(true);
    expect(pills).toEqual([true, false, true, false]);
  });

  it('does not raise the pill while pinned', () => {
    const b = box(2000);
    const pills: boolean[] = [];
    const f = new BottomFollow(b, (v) => pills.push(v));
    f.pin();
    f.arrived();
    expect(pills).toEqual([]);
  });

  it('a jump to an earlier message lets go of the bottom', () => {
    const b = box(3000);
    const f = new BottomFollow(b);
    f.pin();
    f.release();
    b.scrollTop = 900;
    b.height += 300;
    f.resized();
    expect(b.scrollTop).toBe(900);
  });
});
