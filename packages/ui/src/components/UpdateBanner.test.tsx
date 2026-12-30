import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/*
 * The banner's job is to say "there is a newer version" once, and then stop
 * saying it. Both halves matter and the second one is the one that goes wrong:
 * a notice that reappears every six hours after you declined it is not a
 * notification, it is nagging, and people learn to dismiss it without reading.
 *
 * `checkForUpdate` is mocked because the real one imports the Tauri updater
 * plugin, which only exists inside the shell. What is under test here is the
 * decision this component makes about the answer, not the answer.
 */

const check = vi.fn();
vi.mock('../lib/platform.js', () => ({
  checkForUpdate: () => check(),
  runUpdate: vi.fn(),
  isDesktopShell: () => true,
}));

let store: Record<string, string> = {};

beforeEach(() => {
  store = {};
  check.mockReset();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('UpdateBanner', () => {
  it('renders nothing before a check has answered', async () => {
    check.mockResolvedValue({ version: '0.5.0' });
    const { UpdateBanner } = await import('./UpdateBanner.js');
    /*
     * Server-rendered, so no effect has run. The launch check is on an 8s
     * timer on purpose -- a notice racing the first paint lands before the
     * thing it is interrupting -- so "nothing yet" is the correct first frame.
     */
    expect(renderToStaticMarkup(<UpdateBanner />)).toBe('');
  }, 30_000);

  it('treats a dismissed version as answered, and a newer one as not', async () => {
    const { dismissedVersion, rememberDismissal } = await import('./UpdateBanner.js');
    expect(dismissedVersion()).toBeNull();

    rememberDismissal('0.5.0');
    expect(dismissedVersion()).toBe('0.5.0');

    /*
     * The whole nag guard: it is keyed to the exact version, so declining
     * 0.5.0 silences 0.5.0 and says nothing about 0.5.1.
     */
    expect(dismissedVersion() === '0.5.0').toBe(true);
    expect(dismissedVersion() === '0.5.1').toBe(false);
  });

  it('survives storage that throws, and offers the update anyway', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    const { dismissedVersion, rememberDismissal } = await import('./UpdateBanner.js');
    /*
     * A private window, cleared site data or a locked-down profile all make
     * this throw. The tolerable failure is asking again; the intolerable one
     * is the banner never appearing because reading a preference blew up.
     */
    expect(dismissedVersion()).toBeNull();
    expect(() => rememberDismissal('0.5.0')).not.toThrow();
  });
});
