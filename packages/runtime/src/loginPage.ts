/**
 * Catching the log-in page a company's program opens, so it can be shown
 * inside LobstackOS instead of in another program (2026-12-28).
 *
 * A program that opens a page runs what `BROWSER` names, with the address as
 * its one argument. Here that is a stand-in that writes the address into a
 * file this made, and nothing else. On Windows only an .exe will do, so it is
 * Lobstack's own (`HARNESS_PAGE_CATCHER`, login_page.rs); elsewhere it is a
 * two-line script. The address carries a one-time secret: the file is only
 * this user's, and is gone as soon as it is read.
 */

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FILE = 'LOBSTACK_PAGE_FILE';

export interface PageCatch {
  /** What the program is started with, on top of its own environment. */
  env: Record<string, string>;
  /** The page, once the program has opened it. Null when it didn't in time. */
  page(ms: number, signal: AbortSignal): Promise<string | null>;
  end(): void;
}

/** Null when there is nothing on this computer that can stand in. */
export function catchPage(base: NodeJS.ProcessEnv, dir = tmpdir(), platform: NodeJS.Platform = process.platform): PageCatch | null {
  const exe = base['HARNESS_PAGE_CATCHER'];
  if (platform === 'win32' && !exe) return null;
  mkdirSync(dir, { recursive: true });
  const own = mkdtempSync(join(dir, 'lobstack-page-'));
  const file = join(own, 'page');
  writeFileSync(file, '', { mode: 0o600 });
  let opener = exe ?? '';
  if (platform !== 'win32') {
    opener = join(own, 'open');
    writeFileSync(opener, `#!/bin/sh\nprintf %s "$1" > "$${FILE}"\n`);
    chmodSync(opener, 0o700);
  }
  const read = (): string | null => {
    try {
      return readFileSync(file, 'utf8').trim() || null;
    } catch {
      return null;
    }
  };
  return {
    env: { BROWSER: opener, [FILE]: file },
    async page(ms, signal) {
      const until = Date.now() + ms;
      while (Date.now() < until && !signal.aborted) {
        const got = read();
        /* Once more, a moment later: never half of one. */
        if (got) return new Promise((r) => setTimeout(() => r(read()), 60));
        await new Promise((r) => setTimeout(r, 100));
      }
      return null;
    },
    end: () => rmSync(own, { recursive: true, force: true }),
  };
}

/** Whether a page is the company's own, over https. Anything else is never shown as its log-in page. */
export function isPageOf(url: string, hosts: readonly string[]): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}
