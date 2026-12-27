import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentNotifications } from './Drawer.js';
import { resetPrefs, setAgentNotify, writePrefs } from '../lib/notify.js';

afterEach(() => resetPrefs());

describe('an agent’s own Notifications switch (UX 19)', () => {
  it('on unless switched off for it, and off for all when Settings says so', () => {
    expect(renderToStaticMarkup(<AgentNotifications botId="bot_a" name="Ada" />)).toMatch(/checked=""[^>]*\/?>\s*<span class="check__label">Notify me about Ada/);
    setAgentNotify('bot_a', false);
    expect(renderToStaticMarkup(<AgentNotifications botId="bot_a" name="Ada" />)).not.toContain('checked=""');
    setAgentNotify('bot_a', true);
    writePrefs({ on: false });
    const off = renderToStaticMarkup(<AgentNotifications botId="bot_a" name="Ada" />);
    expect(off).toContain('disabled=""');
    expect(off).toContain('Notifications are off for every agent in Settings › General.');
  });
});
