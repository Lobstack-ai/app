import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NotificationsGroup } from './General.js';
import { AgentNotifications } from '../../components/Drawer.js';
import { resetPrefs, setAgentNotify, writePrefs } from '../../lib/notify.js';

afterEach(() => resetPrefs());

describe('Settings › General › Notifications (UX 19)', () => {
  it('on, a quiet default, the count on the icon', () => {
    const html = renderToStaticMarkup(<NotificationsGroup />);
    expect(html).toContain('id="sx-notifications"');
    expect(html).toContain('Notify me');
    expect(html).toContain('Soft sound');
    expect(html).toContain('Count on the app icon');
    // Three switches: on, off (the sound), on.
    const checked = [...html.matchAll(/role="switch"[^>]*aria-checked="(true|false)"/g)].map((m) => m[1]);
    expect(checked).toEqual(['true', 'false', 'true']);
  });

  it('says it is the desktop app’s, in a browser', () => {
    expect(renderToStaticMarkup(<NotificationsGroup />)).toContain('In the desktop app');
  });
});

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
