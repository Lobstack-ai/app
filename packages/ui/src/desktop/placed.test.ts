import { describe, expect, it } from 'vitest';
import { FIRST_PLACED, mayDock, mayKeep, placed, readPlaced, setIn, type ItemKey } from './placed.js';

describe('what is kept in the dock, Start and on the desktop', () => {
  it('adds, takes off and moves, never twice', () => {
    expect(setIn(['lobstack', 'files'], 'mail', true)).toEqual(['lobstack', 'files', 'mail']);
    expect(setIn(['lobstack', 'files', 'mail'], 'mail', true, 0)).toEqual(['mail', 'lobstack', 'files']);
    expect(setIn(['lobstack', 'files'], 'files', false)).toEqual(['lobstack']);
  });
  it('reads what was kept without what it can’t be', () => {
    const got = readPlaced({ dock: ['mail', 'mail', 'nothing', 'ag:1', 'st:c1', 4], pins: 'x', hid: ['r1', 2] });
    expect(got.dock).toEqual(['mail', 'st:c1']);
    expect(got.pins).toEqual(FIRST_PLACED.pins);
    expect(got.hid).toEqual(['r1']);
    expect(mayDock('ag:1')).toBe(false);
  });
  it('never keeps a window that is only there while something is open in it', () => {
    expect(readPlaced({ dock: ['mail', 'ext', 'viewer', 'review'] }).dock).toEqual(['mail']);
    expect(['ext', 'viewer2', 'review', 'markets', 'st:c1'].map((k) => mayKeep(k as ItemKey))).toEqual([false, false, false, true, true]);
  });
  it('is each company’s own', () => {
    placed.set('a', { dock: ['mail'] });
    expect(placed.get('a').dock).toEqual(['mail']);
    expect(placed.get('b')).toEqual(FIRST_PLACED);
  });
});
