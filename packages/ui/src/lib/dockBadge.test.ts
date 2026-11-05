import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDockBadge } from './platform.js';

afterEach(() => {
  delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('the app icon’s count (UX 19)', () => {
  it('sets the count through Tauri’s window API, and clears it at zero', async () => {
    const invoke = vi.fn(async () => undefined);
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke };
    await setDockBadge(3);
    await setDockBadge(0);
    expect(invoke.mock.calls).toEqual([
      ['plugin:window|set_badge_count', { label: 'main', value: 3 }],
      ['plugin:window|set_badge_count', { label: 'main', value: null }],
    ]);
  });

  it('a refusal (Windows has no count badge) is not an error; a browser does nothing', async () => {
    (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: async () => Promise.reject(new Error('unsupported')) };
    await expect(setDockBadge(2)).resolves.toBeUndefined();
    delete (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    await expect(setDockBadge(2)).resolves.toBeUndefined();
  });
});
