import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  channelPaths,
  downloadedChromiums,
  findSystemBrowser,
  forgetWindow,
  KEYCHAIN_MARKER,
  launchPersistent,
  launchTargets,
  markPrefersWindow,
  prefersWindow,
  startsInWindow,
  usesOsKeychain,
  WINDOW_MARKER,
  type LaunchTarget,
} from './launch.js';

/*
 * No browser download: the Edge or Chrome already on the machine is driven
 * first. These pin the order with fake filesystems, so Windows and macOS are
 * checked from a Linux box; the real launch is proved by every session test
 * in this package, which now goes through the same order.
 */

const only = (...paths: string[]) => (p: string) => paths.includes(p);
const labels = (ts: LaunchTarget[]) => ts.map((t) => (t.kind === 'channel' ? `channel:${t.channel}` : t.kind === 'executable' ? t.executablePath : 'playwright'));

describe('which browser is launched', () => {
  const winEnv = {
    LOCALAPPDATA: 'C:\\Users\\b\\AppData\\Local',
    PROGRAMFILES: 'C:\\Program Files',
    'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
  };

  it('on Windows tries Edge before Chrome, and needs no download', () => {
    const ts = launchTargets({ platform: 'win32', env: winEnv, exists: () => false, home: 'C:\\Users\\b' });
    expect(labels(ts)).toEqual(['channel:msedge', 'channel:chrome', 'playwright']);
  });

  it('on macOS and Linux tries Chrome, then Edge, then any Chromium found', () => {
    const mac = launchTargets({ platform: 'darwin', env: {}, exists: only('/Applications/Chromium.app/Contents/MacOS/Chromium'), home: '/Users/b' });
    expect(labels(mac)).toEqual(['channel:chrome', 'channel:msedge', '/Applications/Chromium.app/Contents/MacOS/Chromium', 'playwright']);

    const linux = launchTargets({ platform: 'linux', env: {}, exists: only('/usr/bin/chromium'), home: '/home/b' });
    expect(labels(linux)).toEqual(['channel:chrome', 'channel:msedge', '/usr/bin/chromium', 'playwright']);
  });

  it('puts an explicit HARNESS_BROWSER_EXECUTABLE first, and ignores one that is not there', () => {
    const ts = launchTargets({ platform: 'linux', env: { HARNESS_BROWSER_EXECUTABLE: '/x/chrome' }, exists: only('/x/chrome'), home: '/h' });
    expect(labels(ts)[0]).toBe('/x/chrome');
    const gone = launchTargets({ platform: 'linux', env: { HARNESS_BROWSER_EXECUTABLE: '/nope' }, exists: () => false, home: '/h' });
    expect(labels(gone)[0]).toBe('channel:chrome');
  });

  it('finds Edge where Windows installs it, without launching anything', () => {
    expect(channelPaths('msedge', 'win32', winEnv)).toContain('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
    const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    expect(findSystemBrowser('win32', winEnv, only(edge))).toBe(edge);
    expect(findSystemBrowser('darwin', {}, only('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'))).toBe(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    );
    expect(findSystemBrowser('linux', {}, () => false)).toBeNull();
  });

  describe('a downloaded Chromium', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pw-browsers-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    for (const [rev, layout] of [['1194', 'chrome-linux'], ['1234', 'chrome-linux64']] as const) {
      mkdirSync(join(dir, `chromium-${rev}`, layout), { recursive: true });
      writeFileSync(join(dir, `chromium-${rev}`, layout, 'chrome'), '');
    }
    mkdirSync(join(dir, 'chromium_headless_shell-1234'));

    it('is found by scanning, newest revision first, whatever revision Playwright expects', () => {
      expect(downloadedChromiums(dir, 'linux')).toEqual([
        join(dir, 'chromium-1234', 'chrome-linux64', 'chrome'),
        join(dir, 'chromium-1194', 'chrome-linux', 'chrome'),
      ]);
      const ts = launchTargets({ platform: 'linux', env: { PLAYWRIGHT_BROWSERS_PATH: dir }, home: '/nonexistent-home' });
      expect(labels(ts).slice(-3)).toEqual([
        join(dir, 'chromium-1234', 'chrome-linux64', 'chrome'),
        join(dir, 'chromium-1194', 'chrome-linux', 'chrome'),
        'playwright',
      ]);
    });
  });
});

describe('walking the candidates', () => {
  const targets: LaunchTarget[] = [
    { kind: 'channel', channel: 'msedge', label: 'Microsoft Edge' },
    { kind: 'channel', channel: 'chrome', label: 'Google Chrome' },
    { kind: 'executable', executablePath: '/c/chrome', label: 'the browser at /c/chrome' },
  ];

  it('moves past a browser that is not installed and says which one started', async () => {
    const seen: unknown[] = [];
    const fake = {
      launchPersistentContext: async (_dir: string, opts: Record<string, unknown>) => {
        seen.push(opts.channel ?? opts.executablePath);
        if (opts.channel === 'msedge') throw new Error("Chromium distribution 'msedge' is not found at /opt/microsoft/msedge/msedge");
        return { fake: true };
      },
    };
    const { target } = await launchPersistent(fake as never, '/p', {}, targets);
    expect(target.label).toBe('Google Chrome');
    expect(seen).toEqual(['msedge', 'chrome']);
  });

  it('stops at a locked profile, because every browser would hit the same lock', async () => {
    let calls = 0;
    const fake = {
      launchPersistentContext: async () => {
        calls += 1;
        throw new Error('Failed to create a ProcessSingleton for your profile directory');
      },
    };
    await expect(launchPersistent(fake as never, '/p', {}, targets)).rejects.toThrow(/ProcessSingleton/);
    expect(calls).toBe(1);
  });

  it('lists everything it tried when nothing starts', async () => {
    const fake = { launchPersistentContext: async () => { throw new Error("Executable doesn't exist at /x"); } };
    await expect(launchPersistent(fake as never, '/p', {}, targets)).rejects.toThrow(
      /No browser could be started\. Tried: Microsoft Edge \(not installed\); Google Chrome \(not installed\)/,
    );
  });
});

describe('Chromium keeps a new profile’s key in the OS keychain', () => {
  const fresh = { isNew: () => true, mark: () => undefined, exists: () => false };

  it('on macOS, and on a Linux desktop with a session bus, for a new profile', () => {
    expect(usesOsKeychain('/p', { ...fresh, platform: 'darwin', env: {} })).toBe(true);
    expect(usesOsKeychain('/p', { ...fresh, platform: 'linux', env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' } })).toBe(true);
  });

  it('not in a container or on a server with no keyring, where Chromium would wait for one', () => {
    expect(usesOsKeychain('/p', { ...fresh, platform: 'linux', env: {} })).toBe(false);
    expect(
      usesOsKeychain('/p', {
        ...fresh,
        platform: 'linux',
        env: { DBUS_SESSION_BUS_ADDRESS: 'x' },
        exists: (p) => p === '/.dockerenv',
      }),
    ).toBe(false);
    expect(usesOsKeychain('/p', { ...fresh, platform: 'darwin', env: { HARNESS_BROWSER_BASIC_PASSWORD_STORE: '1' } })).toBe(false);
  });

  /* Switching an existing profile would sign the person out of everything. */
  it('never for a profile that already exists unmarked, and always for one that was marked', () => {
    expect(usesOsKeychain('/p', { ...fresh, isNew: () => false, platform: 'darwin', env: {} })).toBe(false);
    const marked = (p: string) => p === join('/p', KEYCHAIN_MARKER);
    expect(usesOsKeychain('/p', { platform: 'linux', env: {}, exists: marked, isNew: () => false })).toBe(true);
  });

  it('marks the profile when it decides, so the next launch decides the same', () => {
    let marked = '';
    usesOsKeychain('/p', { ...fresh, platform: 'darwin', env: {}, mark: (d) => (marked = d) });
    expect(marked).toBe('/p');
  });

  it('drops exactly Playwright’s two fixed-key switches, which are still in its defaults', async () => {
    const { readFileSync } = await import('node:fs');
    const { createRequire } = await import('node:module');
    const bundle = readFileSync(
      join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'lib/coreBundle.js'),
      'utf8',
    );
    // If a Playwright upgrade renames these, ignoreDefaultArgs silently stops working.
    expect(bundle).toContain('"--use-mock-keychain"');
    expect(bundle).toContain('"--password-store=basic"');

    const dir = mkdtempSync(join(tmpdir(), 'kc-'));
    const seen: Array<Record<string, unknown>> = [];
    const fake = {
      launchPersistentContext: async (_d: string, opts: Record<string, unknown>) => {
        seen.push(opts);
        return {};
      },
    };
    const prev = { bus: process.env.DBUS_SESSION_BUS_ADDRESS };
    try {
      await launchPersistent(fake as never, dir, {}, [{ kind: 'playwright', label: 'x' }]);
      const wanted = process.platform === 'darwin' || (process.platform === 'linux' && prev.bus && !existsSyncSafe('/.dockerenv'));
      expect(seen[0]?.ignoreDefaultArgs).toEqual(wanted ? ['--use-mock-keychain', '--password-store=basic'] : undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('a window on the person’s computer', () => {
  it('never by default: the browser lives in the canvas', () => {
    expect(startsInWindow({ headless: true, wanted: false, chosen: false, canShow: true })).toBe(false);
    expect(startsInWindow({ headless: true, wanted: false, chosen: false, canShow: false })).toBe(false);
  });

  it('only when the person asked, here or for this profile before, and there is a screen', () => {
    expect(startsInWindow({ headless: true, wanted: true, chosen: false, canShow: true })).toBe(true);
    expect(startsInWindow({ headless: true, wanted: false, chosen: true, canShow: true })).toBe(true);
    expect(startsInWindow({ headless: true, wanted: true, chosen: true, canShow: false })).toBe(false);
    /* --headed / HARNESS_BROWSER_HEADED: a developer said so. */
    expect(startsInWindow({ headless: false, wanted: false, chosen: false, canShow: false })).toBe(true);
  });

  it('does not read the old marker a check used to write by itself, and forgets the new one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'win-'));
    try {
      writeFileSync(join(dir, '.lobstack-show-window'), 'old');
      expect(prefersWindow(dir)).toBe(false);
      markPrefersWindow(dir);
      expect(WINDOW_MARKER).not.toBe('.lobstack-show-window');
      expect(prefersWindow(dir)).toBe(true);
      forgetWindow(dir);
      expect(prefersWindow(dir)).toBe(false);
      forgetWindow(dir); // twice is fine
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the server starts headless unless told otherwise', async () => {
    const { parseArgs } = await import('./config.js');
    expect(parseArgs([], {}).headless).toBe(true);
    expect(parseArgs(['--headed'], {}).headless).toBe(false);
    expect(parseArgs([], { HARNESS_BROWSER_HEADED: '1' }).headless).toBe(false);
  });
});

function existsSyncSafe(p: string): boolean {
  try {
    return statSync(p) !== null;
  } catch {
    return false;
  }
}
