/**
 * The sign-in CLI.
 *
 *     pnpm --filter @harness/browser signin -- https://app.example.com/login
 *
 * This is the part of the design that makes the rest of it defensible. The
 * alternative -- storing the user's username and password somewhere and having
 * a bot type them into a form -- is worse in every direction that matters: the
 * password ends up in a model's context and therefore in a transcript and a
 * provider's logs, MFA breaks it anyway, and the blast radius of the store
 * being read is every account rather than one browser profile.
 *
 * So instead: a real Chromium window, on the same profile directory the bots
 * use, driven by the human. They sign in the way they always do -- password
 * manager, hardware key, whatever their IdP demands -- close the window, and
 * the resulting cookies are on disk for the bots to use. No credential ever
 * passes through the agent.
 *
 * Two deliberate differences from the server:
 *
 * - **No domain policy.** The human is driving, and an SSO flow bounces
 *   through identity providers nobody listed in a connector's config. Policing
 *   a person's own browser here would break sign-in and protect nothing; the
 *   policy exists to constrain the *bot*, which is a different threat.
 * - **Headed, always.** A headless sign-in window is a window nobody can use.
 */

import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import type { BrowserContext } from 'playwright-core';
import { parseArgs, positionalArgs, type BrowserConfig } from './config.js';
import { launchPersistent, launchTargets } from './launch.js';

export async function signin(argv = process.argv.slice(2)): Promise<number> {
  const config = parseArgs(argv);
  const [url] = positionalArgs(argv);

  if (!url) {
    console.error(
      `Usage: pnpm --filter @harness/browser signin -- <url> [--profile=name]\n\n` +
        `Opens a real browser window on the profile the agents use, so you can sign in\n` +
        `yourself. Nothing you type is visible to any agent.`,
    );
    return 1;
  }

  const target = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
  mkdirSync(config.userDataDir, { recursive: true });

  console.log(`Profile : ${config.profile}`);
  console.log(`Stored  : ${config.userDataDir}`);
  console.log(`Opening : ${target}`);
  console.log('');
  console.log('Sign in as you normally would, then close the browser window (or press');
  console.log('Enter here) to save the session. Agents reusing this profile will be');
  console.log('signed in from now on, until the site expires the session.');
  console.log('');
  console.log('Anything you sign into here, every agent with this connector can reach.');
  console.log('Use a separate --profile for accounts you do not want to share that way.');
  console.log('');
  /*
   * Say what this actually costs, at the moment it is being paid.
   *
   * The profile directory is a signed-in browser. Chromium binds its cookie
   * encryption to the OS account -- DPAPI on Windows, the Keychain on macOS --
   * so a copied profile does not open on another machine there. On Linux there
   * is no such binding by default and the profile is portable, which is worth
   * saying out loud rather than leaving in a README nobody reads.
   */
  const portable = process.platform !== 'win32' && process.platform !== 'darwin';
  console.log(
    portable
      ? 'Note: on this platform the saved session is not bound to your OS account,\n' +
        'so anyone who copies the profile directory is signed in as you. Keep it on\n' +
        'an encrypted disk, and prefer a separate profile per account.'
      : 'The saved session is encrypted against your operating system account, so\n' +
        'a copy of the profile directory does not open on another machine. Anything\n' +
        'running as you on this machine can still use it.',
  );

  await openSignInWindow(config, target, (context) => waitForFinish(context));

  console.log('');
  console.log(`Session saved to ${config.userDataDir}.`);
  console.log('Nothing you typed was shown to, or stored by, any agent.');
  return 0;
}

/**
 * A headed window on the profile, for a person to sign in; resolves once it
 * has been closed and the profile flushed.
 *
 * Shared by the terminal command above and by the app's "Sign in" button,
 * which starts the bundled browser server with `--signin=<url>` -- the
 * packaged app ships only that one file, so the window has to live in it.
 * `until` decides when the person is done: the window closing, and for the
 * terminal also Enter.
 */
export async function openSignInWindow(
  config: Pick<BrowserConfig, 'userDataDir' | 'executablePath' | 'navigationTimeoutMs'>,
  target: string,
  until: (context: BrowserContext) => Promise<void> = (context) =>
    new Promise((resolve) => context.on('close', () => resolve())),
): Promise<void> {
  mkdirSync(config.userDataDir, { recursive: true });
  // The same launch order the bot's session uses, so the window a person
  // signs in through is the browser the bot will drive.
  const { chromium } = await import('playwright-core');
  const { context } = await launchPersistent(
    chromium,
    config.userDataDir,
    { headless: false, viewport: null, args: ['--disable-dev-shm-usage'] },
    launchTargets({ explicit: config.executablePath }),
  );

  const page = context.pages()[0] ?? (await context.newPage());
  try {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: config.navigationTimeoutMs });
  } catch (error) {
    // A slow login page is not a reason to tear the window down; the human can
    // still type an address. Say what happened and carry on.
    console.error(`Could not open ${target}: ${(error as Error).message.split('\n')[0]}`);
  }

  await until(context);

  // The close has to complete before we exit, or Chromium is killed mid-write
  // and the profile -- which is now the user's saved login -- is left corrupt.
  try {
    await context.close();
  } catch {
    // Already closed by the user. That is the expected path.
  }
}

/** Resolve when the human closes the window, or presses Enter in the terminal. */
function waitForFinish(context: { on(event: 'close', handler: () => void): void }): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      rl.close();
      resolve();
    };

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.on('line', finish);
    rl.on('close', finish);
    context.on('close', finish);
  });
}

const entry = process.argv[1] ?? '';
if (entry.endsWith('signin.ts') || entry.endsWith('signin.js')) {
  signin()
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error('signin failed:', error);
      process.exit(1);
    });
}
