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
    lobstack: { baseUrl: '', hasKey: true, keyHint: '••••a1b2', orgName: '', signIn: null },
    byok: { vendor: 'openai', baseUrl: '', hasKey: false, keyHint: '' },
    ...patch,
  };
}

function render(
  provider: ProviderView,
  auth: MethodResults['system.auth'],
  props: { collapsible?: boolean; signIn?: boolean } = {},
): string {
  const store = new Store();
  const transport = new SilentTransport();
  const actions = new Actions(store, transport);
  store.set({ ready: true, provider, auth, engine: provider.engine });
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ProviderPanel {...props} />
    </RuntimeProvider>,
  );
}

const signedIn: MethodResults['system.auth'] = {
  authenticated: true,
  method: 'byok',
  detail: 'Lobstack Gateway, key ••••a1b2, org Northwind',
};

describe('ProviderPanel', () => {
  /*
   * The sign-in gate renders this panel as the ONLY thing on the page, in
   * front of somebody who cannot get past it without using it. Settings
   * renders the same panel as the tallest section on a page they came to for
   * something else. Collapsing is right in the second case and would put a
   * chevron between a locked-out user and their way back in, in the first --
   * so the default has to be the safe one, and this is the test that keeps it
   * that way when someone later decides collapsed is tidier.
   */
  it('is not collapsible unless asked, so the sign-in gate stays open', () => {
    const html = render(view(), { authenticated: false, method: 'none', detail: 'no key' });
    expect(html).not.toContain('collapse__toggle');
    expect(html).toContain('role="radio"');
    expect(html).toContain('Use an API key instead');
    // On the gate the panel carries no sign-in of its own, so nothing folds.
    expect(render(view(), { authenticated: false, method: 'none', detail: 'no key' }, { signIn: false })).toContain(
      'type="password"',
    );
  });

  it('collapses on request, and says which engine without being opened', () => {
    const html = render(view(), signedIn, { collapsible: true });
    expect(html).toContain('collapse__toggle');
    expect(html).toContain('aria-expanded="false"');
    /* Closed, it still answers both questions it exists to answer. */
    expect(html).toContain('Lobstack Gateway');
    expect(html).toContain('logged in');
    /* ...and the form behind it is genuinely not rendered. */
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('role="radio"');
  });

  it('offers all three engines, with who bills you on each', () => {
    const html = render(view(), signedIn);
    expect(html).toContain('GitHub Copilot');
    expect(html).toContain('Lobstack Gateway');
    expect(html).toContain('Your own key');
    expect(html).toContain('Billed by GitHub');
    expect(html).toContain('Billed by the vendor');
  });

  it('lists the Lobstack Gateway first, as the default', () => {
    const html = render(view(), signedIn);
    const names = [...html.matchAll(/prov-choice__name">([^<]+)/g)].map((m) => m[1]);
    expect(names).toEqual(['Lobstack Gateway', 'GitHub Copilot', 'Your own key']);
  });

  it('offers Log In with Lobstack above the key field for the Gateway', () => {
    const html = render(view({ lobstack: { baseUrl: '', hasKey: false, keyHint: '', orgName: '', signIn: null } }), {
      authenticated: false,
      method: 'none',
      detail: 'Not signed in to Lobstack yet.',
    });
    const button = html.indexOf('Log In with Lobstack</button>');
    expect(button).toBeGreaterThan(-1);
    // Pasting is the fallback, folded under the button until asked for.
    expect(html.indexOf('Use an API key instead')).toBeGreaterThan(button);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('type="password"');
  });

  it('shows who is signed in instead of the button once a key is stored and works', () => {
    const html = render(
      view({ lobstack: { baseUrl: '', hasKey: true, keyHint: '••••f80a', orgName: 'Northwind', signIn: null } }),
      signedIn,
    );
    expect(html).toContain('Logged in to Lobstack');
    expect(html).toContain('Northwind');
    expect(html).toContain('••••f80a');
    expect(html).not.toContain('Log In with Lobstack</button>');
    // The paste field is still reachable, folded, in this state too.
    expect(html).toContain('Use an API key instead');
    expect(html).not.toContain('type="password"');
  });

  it('leaves the sign-in to the gate’s own button when asked to', () => {
    const html = render(view(), signedIn, { signIn: false });
    expect(html).not.toContain('Log In with Lobstack</button>');
    expect(html).toContain('Lobstack API key');
  });

  it('offers no sign-in for an engine that is not the Gateway', () => {
    const html = render(view({ configured: 'byok', engine: 'byok' }), signedIn);
    expect(html).not.toContain('Log In with Lobstack</button>');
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
    expect(html).not.toContain('lsk_live_8');
    // Behind the fold (here, where the gate turns the sign-in off), the key
    // field still says what an empty box will mean.
    expect(render(view(), signedIn, { signIn: false })).toContain('Leave this blank and it stays');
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
    expect(html).toContain('not logged in');
  });

  it('lists the saved key for each vendor, which is in use, and a remove for each one saved', () => {
    const html = render(
      view({
        configured: 'byok',
        engine: 'byok',
        byok: {
          vendor: 'anthropic',
          baseUrl: '',
          hasKey: true,
          keyHint: '••••1111',
          stored: { openai: true, anthropic: false },
        },
      }),
      signedIn,
    );
    expect(html).toContain('Saved keys');
    const rows = [...html.matchAll(/<li class="prov-keys__row">(.*?)<\/li>/g)].map((m) => m[1] ?? '');
    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain('OpenAI');
    expect(rows[0]).toContain('Key saved');
    expect(rows[0]).toContain('Remove');
    expect(rows[0]).not.toContain('in use');
    expect(rows[1]).toContain('Anthropic');
    expect(rows[1]).toContain('No key');
    expect(rows[1]).toContain('in use');
    expect(rows[1]).not.toContain('Remove');
    expect(rows[2]).toContain('xAI');
    expect(rows[3]).toContain('Gemini');
    expect(rows[3]).toContain('No key');
    // Booleans only: the list never carries a hint of a key, in use or not.
    expect(rows.join('')).not.toContain('••••');
    // And nothing in it is drawn as an error.
    expect(html.slice(html.indexOf('Saved keys'))).not.toMatch(/prov-keys[^"]*err/);
  });

  it('does not offer to switch to the engine already in force', () => {
    const html = render(view(), signedIn);
    // "Save and switch" is disabled until something on the form differs.
    expect(html).toMatch(/Save and switch/);
    expect(html).toMatch(/class="btn btn--primary" disabled=""/);
  });
});
