import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  EventName,
  EventPayloads,
  MethodName,
  MethodParams,
  MethodResults,
  ProviderView,
} from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import type { ConnectionStatus, Transport, Unsubscribe } from '../client/transport.js';
import { ProviderPanel } from './ProviderPanel.js';

/**
 * Rendered, not mounted.
 *
 * This package has no DOM and no test renderer, and adding both to assert on
 * three strings would be a heavier dependency than the thing under test.
 * `renderToStaticMarkup` runs the real component with the real store and hands
 * back the markup, which is enough for the two properties that matter here:
 * a picker that cannot be pressed, and an engine's own words reproduced exactly.
 */

class SilentTransport implements Transport {
  readonly url = 'test://';
  readonly calls: Array<{ method: string; params: unknown }> = [];

  async request<M extends MethodName>(
    method: M,
    params: MethodParams[M],
  ): Promise<MethodResults[M]> {
    this.calls.push({ method, params });
    return {} as MethodResults[M];
  }

  on<E extends EventName>(_e: E, _h: (data: EventPayloads[E]) => void): Unsubscribe {
    return () => undefined;
  }

  onOpen(): Unsubscribe {
    return () => undefined;
  }

  onStatus(): Unsubscribe {
    return () => undefined;
  }

  status(): ConnectionStatus {
    return 'open';
  }

  retry(): void {
    /* nothing to retry */
  }

  close(): void {
    /* nothing to close */
  }
}

function view(patch: Partial<ProviderView> = {}): ProviderView {
  return {
    engine: 'lobstack',
    configured: 'lobstack',
    overridden: false,
    lobstack: { baseUrl: '', hasKey: true, keyHint: '••••a1b2' },
    byok: { vendor: 'openai', baseUrl: '', hasKey: false, keyHint: '' },
    ...patch,
  };
}

function render(provider: ProviderView, auth: MethodResults['system.auth']): string {
  const store = new Store();
  const transport = new SilentTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, provider, auth, engine: provider.engine });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ProviderPanel />
    </RuntimeProvider>,
  );
}

const signedIn: MethodResults['system.auth'] = {
  authenticated: true,
  method: 'byok',
  detail: 'Lobstack Gateway, key ••••a1b2, org Northwind',
};

describe('ProviderPanel', () => {
  it('offers all three engines, with who bills you on each', () => {
    const html = render(view(), signedIn);
    expect(html).toContain('GitHub Copilot');
    expect(html).toContain('Lobstack Gateway');
    expect(html).toContain('Your own key');
    expect(html).toContain('Billed by GitHub');
    expect(html).toContain('Billed by the vendor');
  });

  it('leaves the picker pressable when nothing is pinning the engine', () => {
    const html = render(view(), signedIn);
    expect(html).toContain('role="radio"');
    expect(html.match(/disabled="" class="prov-choice/g)).toBeNull();
    expect(html).not.toContain('HARNESS_ENGINE');
  });

  /*
   * A flag wins over anything chosen here. Writing the setting anyway would
   * change the file and the screen while the running engine stayed as it was,
   * so the picker has to look as inert as it is and say why.
   */
  it('renders an inert picker, with the reason, when a flag holds the engine', () => {
    const html = render(view({ overridden: true, engine: 'mock' }), signedIn);
    expect(html).toContain('HARNESS_ENGINE');
    expect(html).toContain('read-only');
    // Every choice, the vendor switch and both fields: nothing in the form is
    // pressable, and the count is on the buttons that are the picker itself.
    const inertChoices = html.match(/disabled="" class="prov-choice/g) ?? [];
    expect(inertChoices).toHaveLength(3);
    // ...and neither is the key field behind them.
    expect(html).toContain('type="password"');
    expect(html.match(/disabled="" placeholder/g) ?? []).toHaveLength(2);
  });

  it('shows the stored key hint and never a key', () => {
    const html = render(view(), signedIn);
    expect(html).toContain('••••a1b2');
    expect(html).toContain('Leave this blank and it stays');
    expect(html).not.toContain('lsk_live_8');
  });

  /*
   * The engine's own account of what is wrong, reproduced exactly. "Not signed
   * in" and "your token expired" and "this host is unreachable" have three
   * different fixes; a paraphrase turns all of them into "broken".
   */
  it('quotes a failed auth verbatim', () => {
    const detail = 'Lobstack Gateway rejected the key: 401 invalid_api_key (key ••••a1b2)';
    const html = render(view(), { authenticated: false, method: 'none', detail });
    expect(html).toContain(detail);
    expect(html).toContain('The engine says');
    expect(html).toContain('not signed in');
  });

  it('does not offer to switch to the engine already in force', () => {
    const html = render(view(), signedIn);
    // "Save and switch" is disabled until something on the form differs.
    expect(html).toMatch(/Save and switch/);
    expect(html).toMatch(/class="btn btn--primary" disabled=""/);
  });
});
