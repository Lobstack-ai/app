import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFixtureServer, type Fixture } from './fixtures.js';
import { DomainPolicy } from './policy.js';
import { BrowserSession } from './session.js';

/**
 * These tests drive a real Chromium against a real local HTTP server.
 *
 * That is deliberate. Every claim this package makes -- a login survives a
 * restart, an off-list redirect is refused, a password never appears in a tool
 * result -- is a claim about what the browser actually does. A mocked
 * Playwright would let all three of those regress silently while the suite
 * stayed green, which is the worst possible outcome for a component whose job
 * is holding the user's credentials.
 *
 * Nothing here touches the network beyond loopback.
 */

let fixture: Fixture;
const profileDirs: string[] = [];

function tempProfile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-browser-'));
  profileDirs.push(dir);
  return dir;
}

function makeSession(allow: string, userDataDir = tempProfile()): BrowserSession {
  return new BrowserSession({
    userDataDir,
    policy: new DomainPolicy(allow),
    headless: true,
    // Short enough that a hung test fails rather than hanging the suite.
    navigationTimeoutMs: 20_000,
    actionTimeoutMs: 10_000,
    maxTextChars: 4_000,
  });
}

beforeAll(async () => {
  fixture = await startFixtureServer();
});

afterAll(async () => {
  await fixture.close();
  for (const dir of profileDirs) rmSync(dir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

describe('reading pages', () => {
  let session: BrowserSession;

  beforeAll(() => {
    session = makeSession('127.0.0.1');
  });
  afterAll(async () => {
    await session.close();
  });

  it('navigates and returns the title with the start of the text', async () => {
    const result = await session.navigate(`${fixture.base}/`);
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain('Fixture Home');
    expect(result.text).toContain('Widget catalogue');
  });

  it('reads the page as text, without scripts, styles or chrome', async () => {
    await session.navigate(`${fixture.base}/`);
    const result = await session.read();

    expect(result.text).toContain('Widget catalogue');
    expect(result.text).toContain('The blue widget costs 40 dollars.');

    // The three kinds of noise a model should never be billed for.
    expect(result.text).not.toContain('SCRIPTNOISE_MARKER');
    expect(result.text).not.toContain('#222222');
    expect(result.text).not.toContain('NAVJUNK_MARKER');
    expect(result.text).not.toContain('FOOTERJUNK_MARKER');
    // display:none content is not on the page as far as a reader is concerned.
    expect(result.text).not.toContain('HIDDENJUNK_MARKER');
    // And no markup survived.
    expect(result.text).not.toMatch(/<\/?[a-z]/i);
  });

  it('reads one element when given a selector', async () => {
    await session.navigate(`${fixture.base}/`);
    const result = await session.read('main h1');
    expect(result.text).toContain('Widget catalogue');
    expect(result.text).not.toContain('blue widget');
  });

  it('says so when a selector matches nothing, instead of failing opaquely', async () => {
    await session.navigate(`${fixture.base}/`);
    const result = await session.read('#nothing-here');
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/No element matches/i);
    expect(result.text).toMatch(/browser_find/);
  });

  it('caps a long page and says that it did', async () => {
    await session.navigate(`${fixture.base}/long`);
    const result = await session.read();
    expect(result.text).toContain('Long page');
    expect(result.text).toMatch(/\[truncated: showing the first/);
  });

  it('reports the current url and title', async () => {
    await session.navigate(`${fixture.base}/form`);
    const result = await session.current();
    expect(result.text).toContain('/form');
    expect(result.text).toContain('Search');
  });
});

/* ------------------------------------------------------------------ */
/* Finding and acting                                                  */
/* ------------------------------------------------------------------ */

describe('finding and acting on elements', () => {
  let session: BrowserSession;

  beforeAll(() => {
    session = makeSession('127.0.0.1');
  });
  afterAll(async () => {
    await session.close();
  });

  it('numbers interactive elements in the documented format', async () => {
    await session.navigate(`${fixture.base}/`);
    const result = await session.find('*');

    expect(result.text).toMatch(/^\[\d+\] link "Open the search form"$/m);
    expect(result.text).toMatch(/^\[\d+\] button "Do nothing at all"$/m);
  });

  it('gives the same number to the same element across two searches', async () => {
    await session.navigate(`${fixture.base}/`);
    const all = await session.find('*');
    const narrow = await session.find('search form');

    const fromAll = refFor(all.text, 'Open the search form');
    const fromNarrow = refFor(narrow.text, 'Open the search form');
    expect(fromNarrow).toBe(fromAll);
  });

  it('clicks the element the number refers to', async () => {
    await session.navigate(`${fixture.base}/`);
    const found = await session.find('Open the search form');
    const ref = refFor(found.text, 'Open the search form');

    const clicked = await session.click(ref);
    expect(clicked.isError).toBeFalsy();
    expect(clicked.text).toContain('/form');
    expect(clicked.text).toContain('Search the catalogue');
  });

  it('types into a field and submits, reaching the result page', async () => {
    await session.navigate(`${fixture.base}/form`);
    const found = await session.find('Query');
    const ref = refFor(found.text, 'Query');

    const typed = await session.type(ref, 'blue widget', true);
    expect(typed.isError).toBeFalsy();
    expect(typed.text).toContain('/result?');
    expect(typed.text).toContain('q=blue+widget');
    expect(typed.text).toContain('You searched for: blue widget');
  });

  it('chooses an option from a dropdown', async () => {
    await session.navigate(`${fixture.base}/form`);
    const found = await session.find('Size');
    const ref = refFor(found.text, 'Size');

    const selected = await session.select(ref, 'Large');
    expect(selected.isError).toBeFalsy();
    expect(selected.text).toContain('Large');
  });

  it('goes back and reloads', async () => {
    await session.navigate(`${fixture.base}/`);
    await session.navigate(`${fixture.base}/form`);

    const back = await session.back();
    expect(back.isError).toBeFalsy();
    expect(back.text).toContain('Widget catalogue');

    const reloaded = await session.reload();
    expect(reloaded.isError).toBeFalsy();
    expect(reloaded.text).toContain('Widget catalogue');
  });

  it('explains a stale ref in words, not with a stack trace', async () => {
    await session.navigate(`${fixture.base}/`);
    const found = await session.find('*');
    const ref = refFor(found.text, 'Open the search form');

    await session.navigate(`${fixture.base}/form`);
    const clicked = await session.click(ref);

    expect(clicked.isError).toBe(true);
    expect(clicked.text).toMatch(/that element is gone/i);
    expect(clicked.text).toMatch(/browser_find again/i);
    // The point of the message is that none of this leaks out.
    expect(clicked.text).not.toMatch(/\n\s+at /);
    expect(clicked.text).not.toContain('playwright');
    expect(clicked.text).not.toContain('Call log');
  });

  it('explains a number that was never handed out', async () => {
    await session.navigate(`${fixture.base}/`);
    await session.find('*');
    const clicked = await session.click(9_999);

    expect(clicked.isError).toBe(true);
    expect(clicked.text).toMatch(/no element \[9999\]/i);
    expect(clicked.text).not.toMatch(/\n\s+at /);
  });

  it('asks for a browser_find before acting on a page that has had none', async () => {
    const fresh = makeSession('127.0.0.1');
    try {
      await fresh.navigate(`${fixture.base}/`);
      const clicked = await fresh.click(1);
      expect(clicked.isError).toBe(true);
      expect(clicked.text).toMatch(/no element numbers for this page yet/i);
    } finally {
      await fresh.close();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Secrets                                                             */
/* ------------------------------------------------------------------ */

describe('never returning secrets', () => {
  let session: BrowserSession;

  beforeAll(() => {
    session = makeSession('127.0.0.1');
  });
  afterAll(async () => {
    await session.close();
  });

  it('never puts a password field value in browser_find output', async () => {
    await session.navigate(`${fixture.base}/form`);
    const result = await session.find('*');

    expect(result.text).not.toContain('hunter2-NEVER-SHOW-THIS');
    // The field is still listed -- hiding it entirely would leave the model
    // unable to say "this page wants a password".
    expect(result.text).toMatch(/^\[\d+\] password "Password"/m);
    expect(result.text).toContain('withheld');
  });

  it('does not leak the password through a page read either', async () => {
    await session.navigate(`${fixture.base}/form`);
    const result = await session.read();
    expect(result.text).not.toContain('hunter2-NEVER-SHOW-THIS');
  });

  it('refuses to type into a password field, and points at the sign-in script', async () => {
    await session.navigate(`${fixture.base}/form`);
    const found = await session.find('*');
    const ref = refFor(found.text, 'Password');

    const typed = await session.type(ref, 'hunter2');
    expect(typed.isError).toBe(true);
    expect(typed.text).toMatch(/do not type credentials/i);
    expect(typed.text).toMatch(/browser_signin_required/);
  });

  it('tells a bot at a login wall to stop and hand over to a human', () => {
    const result = session.signinRequired(`${fixture.base}/form`, 'work');
    expect(result.isError).toBeFalsy();
    expect(result.text).toContain('pnpm --filter @harness/browser signin');
    // The app's way in is the bot's own profile now, not a connector.
    expect(result.text).toContain('Sign in to a website');
    expect(result.text).not.toMatch(/Browser connector/);
    expect(result.text).toContain('work');
    expect(result.text).toMatch(/do not ask anyone for a password/i);
  });
});

/* ------------------------------------------------------------------ */
/* The domain policy, end to end                                       */
/* ------------------------------------------------------------------ */

describe('the allowed-domain policy in the browser', () => {
  it('refuses a navigation to a host that is not on the list', async () => {
    const session = makeSession('127.0.0.1');
    try {
      const result = await session.navigate(`${fixture.altBase}/`);
      expect(result.isError).toBe(true);
      expect(result.text).toContain('localhost');
      expect(result.text).toMatch(/not in this browser's allowed-domain list/i);

      // And it refused without loading anything.
      const where = await session.current();
      expect(where.text).not.toContain('localhost');
    } finally {
      await session.close();
    }
  });

  it('refuses a redirect that leaves the allowed list mid-navigation', async () => {
    // The attack this exists for: a page the bot was told to read sends the
    // browser, cookies and all, somewhere else.
    const session = makeSession('127.0.0.1');
    try {
      const result = await session.navigate(`${fixture.base}/redirect-offsite`);
      expect(result.isError).toBe(true);
      expect(result.text).toContain('localhost');
      expect(result.text).toMatch(/refused/i);
      expect(result.text).not.toMatch(/\n\s+at /);
    } finally {
      await session.close();
    }
  });

  it('stops a page-initiated navigation off the list, before it is made', async () => {
    // This is the interceptor rather than the arrival check: the bot follows a
    // link the page put there, and the request never leaves the browser.
    const session = makeSession('127.0.0.1');
    try {
      await session.navigate(`${fixture.base}/`);
      const found = await session.find('Leave for another host');
      const ref = refFor(found.text, 'Leave for another host');

      const clicked = await session.click(ref);
      expect(clicked.isError).toBe(true);
      expect(clicked.text).toContain('localhost');
      expect(clicked.text).toMatch(/refused/i);
      expect(clicked.text).not.toMatch(/\n\s+at /);

      // Wherever the browser ends up, it is not on the off-list host.
      const where = await session.current();
      expect(where.text).not.toContain('localhost');
    } finally {
      await session.close();
    }
  });

  it('permits the same navigation under --allow=*', async () => {
    const session = makeSession('*');
    try {
      const result = await session.navigate(`${fixture.altBase}/`);
      expect(result.isError).toBeFalsy();
      expect(result.text).toContain('Widget catalogue');

      const redirected = await session.navigate(`${fixture.base}/redirect-offsite`);
      expect(redirected.isError).toBeFalsy();
      expect(redirected.text).toContain('Widget catalogue');
    } finally {
      await session.close();
    }
  });

  it('refuses when nothing at all is configured', async () => {
    const session = makeSession('');
    try {
      const result = await session.navigate(`${fixture.base}/`);
      expect(result.isError).toBe(true);
      expect(result.text).toMatch(/no allowed domains configured/i);
    } finally {
      await session.close();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Persistence -- the core promise                                     */
/* ------------------------------------------------------------------ */

describe('persistent authentication', () => {
  it('keeps a login cookie across a full browser restart', async () => {
    // This is the whole product claim: the human signs in once, and every
    // later run is already authenticated. If this test ever fails, the
    // connector has stopped being worth having.
    const profile = tempProfile();

    const first = makeSession('127.0.0.1', profile);
    await first.navigate(`${fixture.base}/setcookie`);
    const before = await first.navigate(`${fixture.base}/whoami`);
    expect(before.text).toContain('harness_session=abc123');
    // A clean close is what flushes the cookie jar to disk.
    await first.close();

    const second = makeSession('127.0.0.1', profile);
    try {
      const after = await second.navigate(`${fixture.base}/whoami`);
      expect(after.text).toContain('harness_session=abc123');
    } finally {
      await second.close();
    }
  });

  it('keeps separate profiles separate', async () => {
    // Two connectors, two identities. A profile that leaked into another one
    // would mean a bot scoped to one account could act as another.
    const profile = tempProfile();
    const signedIn = makeSession('127.0.0.1', profile);
    await signedIn.navigate(`${fixture.base}/setcookie`);
    await signedIn.close();

    const other = makeSession('127.0.0.1');
    try {
      const result = await other.navigate(`${fixture.base}/whoami`);
      expect(result.text).not.toContain('harness_session');
      expect(result.text).toContain('(none)');
    } finally {
      await other.close();
    }
  });
});

/* ------------------------------------------------------------------ */
/* Surviving a crash                                                   */
/* ------------------------------------------------------------------ */

describe('robustness', () => {
  // Kills the browser by its profile directory, which is on its command line.
  const canKill = process.platform !== 'win32';

  it.skipIf(!canKill)('relaunches after the browser is killed, rather than wedging', async () => {
    // A connector that returns "target closed" forever after one crash is a
    // connector an agent learns to stop calling.
    const profile = tempProfile();
    const session = makeSession('127.0.0.1', profile);
    try {
      await session.navigate(`${fixture.base}/`);

      // No leading dashes in the pattern: pkill would read them as its own
      // options. A non-zero status means nothing matched, which would make the
      // rest of this test prove nothing.
      const killed = spawnSync('pkill', ['-9', '-f', `user-data-dir=${profile}`]);
      expect(killed.status, 'expected to find a Chromium to kill').toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 500));

      // The call that lands on the corpse says so in words.
      const duringCrash = await session.navigate(`${fixture.base}/`);
      if (duringCrash.isError) {
        expect(duringCrash.text).toMatch(/closed unexpectedly|retry once|browser/i);
        expect(duringCrash.text).not.toMatch(/\n\s+at /);
      }

      // And the next one works, because a new browser was started.
      const afterCrash = await session.navigate(`${fixture.base}/`);
      expect(afterCrash.isError).toBeFalsy();
      expect(afterCrash.text).toContain('Widget catalogue');
    } finally {
      await session.close();
    }
  });

  it('refuses cleanly once the session has been shut down', async () => {
    const session = makeSession('127.0.0.1');
    await session.navigate(`${fixture.base}/`);
    await session.close();

    const result = await session.navigate(`${fixture.base}/`);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/shut down/i);
    expect(result.text).not.toMatch(/\n\s+at /);
  });
});

/* ------------------------------------------------------------------ */
/* Tabs and screenshots                                                */
/* ------------------------------------------------------------------ */

describe('tabs and screenshots', () => {
  let session: BrowserSession;

  beforeAll(() => {
    session = makeSession('127.0.0.1');
  });
  afterAll(async () => {
    await session.close();
  });

  it('opens, lists and closes tabs', async () => {
    await session.navigate(`${fixture.base}/`);

    const opened = await session.newTab(`${fixture.base}/form`);
    expect(opened.isError).toBeFalsy();
    expect(opened.text).toContain('/form');

    const listed = await session.tabs();
    expect(listed.text).toContain('2 tabs');
    expect(listed.text).toMatch(/^\* \[1\]/m);

    const closed = await session.closeTab(1);
    expect(closed.isError).toBeFalsy();
    expect((await session.tabs()).text).toContain('1 tab');
  });

  it('refuses to open a tab outside the allowed domains', async () => {
    const result = await session.newTab(`${fixture.altBase}/`);
    expect(result.isError).toBe(true);
    expect(result.text).toContain('localhost');
    expect((await session.tabs()).text).toContain('1 tab');
  });

  it('explains a tab number that does not exist', async () => {
    const result = await session.closeTab(42);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/no tab 42/i);
  });

  it('returns a screenshot as an image block', async () => {
    await session.navigate(`${fixture.base}/`);
    const result = await session.screenshot();

    expect(result.isError).toBeFalsy();
    expect(result.image?.mimeType).toBe('image/png');
    expect((result.image?.data.length ?? 0) > 1_000).toBe(true);
    // PNG magic, base64-encoded.
    expect(result.image?.data.startsWith('iVBORw0KGgo')).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Pull the ref number out of a `[3] link "Open the search form"` line. */
function refFor(findOutput: string, label: string): number {
  const line = findOutput
    .split('\n')
    .find((candidate) => /^\[\d+\]/.test(candidate) && candidate.includes(`"${label}"`));
  if (!line) throw new Error(`no element labelled "${label}" in:\n${findOutput}`);
  const match = /^\[(\d+)\]/.exec(line);
  return Number(match?.[1]);
}
