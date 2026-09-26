import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider, readRailFoot, writeRailFoot } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { Rail } from './Rail.js';

/**
 * The rail's bottom menu.
 *
 * There was no coverage of this footer at all -- `Rail.test.tsx` asserts only
 * on the bots and channels above it -- which is how seven permanent rows and a
 * Repositories destination nobody wanted there survived as long as they did.
 * These are the properties the fold must not lose.
 */

function render(): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, status: 'open', channels: [], bots: [] });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <Rail />
    </RuntimeProvider>,
  );
}

/*
 * This package's tests run in node, which has neither `localStorage` nor
 * `matchMedia`. That is not an inconvenience to work around -- it is the exact
 * shape of the private-window case the helpers are written to survive, and the
 * reason they are wrapped in try/catch. So: a real stub where persistence is
 * the thing under test, and nothing at all where the fallback is.
 */
function stubStorage(): void {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
    },
  });
}

function dropStorage(): void {
  Reflect.deleteProperty(globalThis, 'localStorage');
}

beforeEach(stubStorage);
afterEach(dropStorage);

describe('the rail footer', () => {
  it('keeps Approvals out of the fold', () => {
    writeRailFoot(false);
    const html = render();
    expect(html).toContain('Approvals');
    // Everything else is gone while it is closed...
    expect(html).not.toContain('Routines');
    expect(html).not.toContain('Settings');
    // ...and the way back is offered.
    expect(html).toContain('More');
    expect(html).toContain('aria-expanded="false"');
  });

  it('shows the rest when open', () => {
    writeRailFoot(true);
    const html = render();
    for (const label of ['Approvals', 'Routines', 'Connectors', 'Skills', 'Spend', 'Settings']) {
      expect(html, label).toContain(label);
    }
    expect(html).toContain('aria-expanded="true"');
  });

  it('no longer offers Repositories as a destination', () => {
    writeRailFoot(true);
    // Not in the fold, not pinned above it, not anywhere -- it is a chip in the
    // thread header now, and a rail row would be a second way to reach a
    // screen that no longer exists.
    expect(render()).not.toContain('Repositories');
  });

  it('remembers the choice', () => {
    writeRailFoot(false);
    expect(readRailFoot()).toBe(false);
    writeRailFoot(true);
    expect(readRailFoot()).toBe(true);
  });

  it('survives storage throwing', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('private mode');
      },
    });
    // Neither call may throw. A private window must still get a rail, and the
    // footer must still open -- a caught write that left `readRailFoot` to
    // throw on the way back out would be a blank sidebar, not a lost setting.
    expect(() => writeRailFoot(true)).not.toThrow();
    expect(typeof readRailFoot()).toBe('boolean');
  });

  it('defaults open where neither storage nor matchMedia exists', () => {
    // Node, and any other environment without a viewport to ask. Nothing is
    // hidden by default in a place that cannot tell how wide it is.
    dropStorage();
    expect(globalThis.matchMedia).toBeUndefined();
    expect(readRailFoot()).toBe(true);
  });
});
