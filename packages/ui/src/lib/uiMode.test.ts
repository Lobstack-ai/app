import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markWelcomed, resetUiModeMemory, resolveUiMode, setUiMode, storedUiMode } from './uiMode.js';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';

/** A localStorage that lives for one test. Node has none. */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const g = globalThis as { localStorage?: Storage };

beforeEach(() => {
  g.localStorage = memoryStorage();
  resetUiModeMemory();
});

afterEach(() => {
  delete g.localStorage;
  resetUiModeMemory();
});

describe('who starts simple', () => {
  it('a workspace that has never had an agent starts simple, with the welcome due', () => {
    expect(resolveUiMode('ws_new', true)).toEqual({ mode: 'simple', welcome: 'due' });
  });

  it('a workspace with agents is somebody’s existing work: advanced, no welcome', () => {
    expect(resolveUiMode('ws_old', false)).toEqual({ mode: 'advanced', welcome: 'done' });
  });

  it('is decided once: making the first agent does not flip a new workspace to advanced', () => {
    resolveUiMode('ws_new', true);
    // Next launch: the workspace now has an agent.
    expect(resolveUiMode('ws_new', false).mode).toBe('simple');
  });

  it('an existing user keeps advanced even if their agents are later all deleted', () => {
    resolveUiMode('ws_old', false);
    expect(resolveUiMode('ws_old', true)).toEqual({ mode: 'advanced', welcome: 'done' });
  });

  it('a second workspace made by somebody already here starts simple and skips the welcome', () => {
    resolveUiMode('ws_old', false);
    expect(resolveUiMode('ws_second', true, 'ws_old')).toEqual({ mode: 'simple', welcome: 'done' });
    setUiMode('ws_simple_person', 'simple');
    expect(resolveUiMode('ws_third', true, 'ws_simple_person')).toEqual({ mode: 'simple', welcome: 'done' });
  });

  it('Show advanced is remembered per workspace, either way', () => {
    resolveUiMode('ws_a', true);
    resolveUiMode('ws_b', false);
    setUiMode('ws_a', 'advanced');
    setUiMode('ws_b', 'simple');
    expect(storedUiMode('ws_a')?.mode).toBe('advanced');
    expect(storedUiMode('ws_b')?.mode).toBe('simple');
  });

  it('without storage, one window still stays consistent', () => {
    delete g.localStorage;
    expect(resolveUiMode('ws_x', true).mode).toBe('simple');
    expect(resolveUiMode('ws_x', false).mode).toBe('simple');
  });

  it('a private window whose storage throws does not break the decision', () => {
    g.localStorage = {
      ...memoryStorage(),
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(resolveUiMode('ws_y', false)).toEqual({ mode: 'advanced', welcome: 'done' });
  });
});

describe('the welcome shows once', () => {
  it('is due on a new workspace, and never again once finished or skipped', () => {
    expect(resolveUiMode('ws_new', true).welcome).toBe('due');
    markWelcomed('ws_new');
    expect(resolveUiMode('ws_new', true).welcome).toBe('done');
    // Turning advanced on and off again does not bring it back.
    setUiMode('ws_new', 'advanced');
    setUiMode('ws_new', 'simple');
    expect(storedUiMode('ws_new')?.welcome).toBe('done');
  });

  it('is never owed to an existing workspace', () => {
    expect(resolveUiMode('ws_old', false).welcome).toBe('done');
  });
});

describe('the window applies it at boot', () => {
  it('the fixtures boot simple with no welcome, as a new person sees it (2026-12 sweep), and the store says so', async () => {
    const store = new Store();
    const actions = new Actions(store, new FixtureTransport());
    await actions.boot();
    expect(store.getSnapshot().simple).toBe(true);
    expect(store.getSnapshot().welcomeDue).toBe(false);
  });

  it('an existing workspace on a real daemon boots advanced; the demo flag alone makes it simple', () => {
    expect(resolveUiMode('ws_real', false).mode).toBe('advanced');
    expect(resolveUiMode('ws_demo', false, null, true)).toEqual({ mode: 'simple', welcome: 'done' });
    // An empty demo workspace is still a new one: simple, like any new workspace.
    expect(resolveUiMode('ws_demo_new', true, null, true).mode).toBe('simple');
  });

  it('an empty workspace boots simple with the welcome due; finishing it clears it', async () => {
    const transport = new FixtureTransport();
    const request = transport.request.bind(transport);
    // The fixture workspace, emptied: no agent has ever been made here.
    (transport as { request: typeof transport.request }).request = (async (method: string, params: unknown) => {
      const out = await (request as (m: string, p: unknown) => Promise<unknown>)(method, params);
      return method === 'system.bootstrap' ? { ...(out as object), bots: [] } : out;
    }) as typeof transport.request;
    const store = new Store();
    const actions = new Actions(store, transport);
    await actions.boot();
    expect(store.getSnapshot().simple).toBe(true);
    expect(store.getSnapshot().welcomeDue).toBe(true);
    actions.finishWelcome();
    expect(store.getSnapshot().welcomeDue).toBe(false);
    await actions.boot();
    expect(store.getSnapshot().welcomeDue).toBe(false);
    actions.setSimple(false);
    await actions.boot();
    expect(store.getSnapshot().simple).toBe(false);
  });
});
