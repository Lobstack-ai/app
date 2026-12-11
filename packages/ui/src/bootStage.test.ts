import { describe, expect, it } from 'vitest';
import { BOOT_GIVE_UP_MS, bootStage } from './App.js';

/* The boot screen's one line, through the real stages of a start (Brandon, 2026-12-09). */
describe('the boot screen', () => {
  it('says Starting, then Connecting while it dials, then Opening your workspace once the service answers', () => {
    expect(bootStage('connecting', 0)).toBe('Starting');
    expect(bootStage('connecting', 2000)).toBe('Connecting');
    expect(bootStage('reconnecting', 0)).toBe('Connecting');
    expect(bootStage('open', 0)).toBe('Opening your workspace');
  });

  it('stops waiting at fifteen seconds and says so', () => {
    expect(BOOT_GIVE_UP_MS).toBe(15_000);
  });
});
