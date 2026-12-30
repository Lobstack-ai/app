import { describe, expect, it } from 'vitest';
import { NavHistory, placeKey, type Place } from './navHistory.js';
import type { View } from '../state/store.js';

const at = (view: View, label: string = view.kind): Place => ({ key: placeKey(view), view, label });

describe('the back stack', () => {
  it('walks back and forward, and a new visit drops what was ahead', () => {
    const h = new NavHistory();
    h.visit(at({ kind: 'home' }));
    h.visit(at({ kind: 'library' }));
    h.visit(at({ kind: 'skills' }));
    expect(h.back()?.key).toBe('library');
    // The navigation lands where the cursor points: not a new visit.
    h.visit(at({ kind: 'library' }));
    expect(h.canForward()).toBe(true);
    expect(h.back()?.key).toBe('home');
    expect(h.back()).toBeNull();
    expect(h.forward()?.key).toBe('library');
    h.visit(at({ kind: 'spend' }));
    expect(h.canForward()).toBe(false);
  });

  it('refreshes a label in place rather than adding a visit', () => {
    const h = new NavHistory();
    h.visit(at({ kind: 'thread', threadId: 't1' }, 'New thread'));
    h.visit(at({ kind: 'thread', threadId: 't1' }, 'Flaky auth test'));
    expect(h.canBack()).toBe(false);
    expect(h.recent(5)[0]?.label).toBe('Flaky auth test');
  });
});

describe('recent places', () => {
  it('lists the last five distinct places, newest first, not counting here or the forms', () => {
    const h = new NavHistory();
    const views: View[] = [
      { kind: 'home' },
      { kind: 'thread', threadId: 'a' },
      { kind: 'first_bot' },
      { kind: 'library' },
      { kind: 'thread', threadId: 'b' },
      { kind: 'home' },
      { kind: 'channel', channelId: 'c' },
      { kind: 'skills' },
      { kind: 'spend' },
    ];
    for (const v of views) h.visit(at(v));
    expect(h.recent(5, 'spend').map((p) => p.key)).toEqual([
      'skills',
      'channel:c',
      'home',
      'thread:b',
      'library',
    ]);
  });
});
