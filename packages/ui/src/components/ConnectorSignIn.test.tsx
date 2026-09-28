import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { BrowserSignIn, ConnectorSignIn } from './ConnectorSignIn.js';

function render(el: JSX.Element): string {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  return renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
}

describe('signing in to a connector', () => {
  it('offers the GitHub CLI login even before the relay has answered', () => {
    const html = render(<ConnectorSignIn kind="github" onDone={() => undefined} />);
    expect(html).toContain('Use my GitHub CLI login');
  });

  it('offers nothing for a kind with no sign-in, so the token form stands alone', () => {
    expect(render(<ConnectorSignIn kind="stripe" onDone={() => undefined} />)).toBe('');
  });

  it('asks for a bot first on a browser connector nobody has', () => {
    expect(render(<BrowserSignIn connectorId="c1" bots={[]} />)).toContain('Give this connector to a bot first');
  });
});
