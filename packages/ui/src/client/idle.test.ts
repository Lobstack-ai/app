import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_MS, restsWhenIdle, watchIdle } from './idle.js';

describe('a tab nobody is using', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const start = (busy = { on: false }) => {
    const on = new EventTarget();
    const rest = vi.fn();
    return { on, rest, busy, stop: watchIdle({ on, rest, busy: () => busy.on }) };
  };

  it('lets go after five minutes, and not while somebody is there', () => {
    const t = start();
    vi.advanceTimersByTime(IDLE_MS - 30_000);
    t.on.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(IDLE_MS - 30_000);
    expect(t.rest).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(t.rest).toHaveBeenCalled();
    t.stop();
  });

  it('stays while an agent works, and five minutes more to read what it did', () => {
    const t = start({ on: true });
    vi.advanceTimersByTime(IDLE_MS * 4);
    t.busy.on = false;
    vi.advanceTimersByTime(IDLE_MS - 30_000);
    expect(t.rest).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(t.rest).toHaveBeenCalled();
    t.stop();
  });

  it('only on a Lobstack Cloud computer', () => {
    expect(restsWhenIdle('wss://quiet-otter-1.lobstack.cloud')).toBe(true);
    for (const no of ['ws://127.0.0.1:8787', 'wss://my-server.example', 'wss://lobstack.cloud.example.com', 'ws://x.lobstack.cloud', '']) expect(restsWhenIdle(no)).toBe(false);
  });
});
