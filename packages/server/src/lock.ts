/**
 * The lock screen. LobstackOS's own, over its own desktop: it keeps somebody
 * at the keyboard out of LobstackOS, and is not the computer's lock.
 *
 * The daemon decides, not the page: locked is written to disk, so a reload or
 * a restart stays locked, and while it is locked the daemon answers the
 * window only what the lock screen itself needs (`LOCKED_ALLOWS`). Agents,
 * phones and other people's connections are not affected.
 *
 * The PIN is kept as a scrypt hash with its own salt, in a file only this
 * account can read. A wrong one costs time: five tries, then a wait that
 * doubles, which also survives a restart. Forgotten: the recovery words make a
 * new one (rpcSetup.ts). Without those either, delete `lock.json` in the data
 * folder, which only somebody with the computer's own account can.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PIN_RE, weakPin } from '@harness/core';

interface Saved {
  salt?: string;
  hash?: string;
  locked: boolean;
  wrong: number;
  waitUntil: number;
}

const FREE_TRIES = 5;
const FIRST_WAIT = 30_000;
const LONGEST_WAIT = 60 * 60_000;
const COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const derive = (pin: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => scrypt(pin, salt, 32, COST, (err, key) => (err ? reject(err) : resolve(key))));

export type Tried = { ok: true } | { ok: false; reason: 'wrong' | 'wait'; waitMs: number; left: number };

export class ScreenLock {
  private s: Saved = { locked: false, wrong: 0, waitUntil: 0 };
  /** One try at a time, so tries sent together can't share the count. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string | null,
    private readonly now: () => number = Date.now,
  ) {
    if (!file) return;
    try {
      const got = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved>;
      this.s = { ...this.s, ...got, locked: got.locked === true };
    } catch {
      /* No file yet: no PIN, not locked. */
    }
  }

  private save(next: Partial<Saved>): void {
    this.s = { ...this.s, ...next };
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const part = `${this.file}.part`;
    writeFileSync(part, JSON.stringify(this.s), { mode: 0o600 });
    renameSync(part, this.file);
  }

  get hasPin(): boolean {
    return Boolean(this.s.hash && this.s.salt);
  }
  get locked(): boolean {
    return this.s.locked;
  }
  get waitMs(): number {
    return Math.max(0, this.s.waitUntil - this.now());
  }

  lock(): void {
    if (!this.s.locked) this.save({ locked: true });
  }

  /** Opened by the computer's own check, or by a press when there is no PIN. */
  open(): void {
    this.save({ locked: false, wrong: 0, waitUntil: 0 });
  }

  tryPin(pin: string): Promise<Tried> {
    const next = this.turn.then(async (): Promise<Tried> => {
      if (this.waitMs > 0) return { ok: false, reason: 'wait', waitMs: this.waitMs, left: 0 };
      if (!this.s.hash || !this.s.salt) return { ok: true };
      const got = await derive(pin, Buffer.from(this.s.salt, 'hex'));
      const want = Buffer.from(this.s.hash, 'hex');
      if (got.length === want.length && timingSafeEqual(got, want)) {
        this.save({ wrong: 0, waitUntil: 0 });
        return { ok: true };
      }
      const wrong = this.s.wrong + 1;
      const over = wrong - FREE_TRIES;
      const wait = over >= 0 ? Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** over) : 0;
      this.save({ wrong, waitUntil: wait ? this.now() + wait : 0 });
      return { ok: false, reason: wait ? 'wait' : 'wrong', waitMs: wait, left: Math.max(0, FREE_TRIES - wrong) };
    });
    this.turn = next.catch(() => undefined);
    return next;
  }

  /** Make, change or (null) remove the PIN. Changing and removing need the one in use. */
  async setPin(pin: string | null, current?: string): Promise<Tried | { ok: false; reason: 'digits' | 'weak'; waitMs: 0; left: 0 }> {
    if (pin !== null && !PIN_RE.test(pin)) return { ok: false, reason: 'digits', waitMs: 0, left: 0 };
    if (pin !== null && weakPin(pin)) return { ok: false, reason: 'weak', waitMs: 0, left: 0 };
    if (this.hasPin) {
      const tried = await this.tryPin(current ?? '');
      if (!tried.ok) return tried;
    }
    await this.write(pin);
    return { ok: true };
  }
  private async write(pin: string | null): Promise<void> {
    if (pin === null) return this.save({ salt: '', hash: '' });
    const salt = randomBytes(16);
    this.save({ salt: salt.toString('hex'), hash: (await derive(pin, salt)).toString('hex') });
  }

  /** A new PIN for whoever proved it is them another way (the recovery words). Doesn't open the screen. */
  async newPin(pin: string): Promise<'ok' | 'digits' | 'weak'> {
    if (!PIN_RE.test(pin)) return 'digits';
    if (weakPin(pin)) return 'weak';
    await this.write(pin);
    this.save({ wrong: 0, waitUntil: 0 });
    return 'ok';
  }
}

/** What the window may ask while locked: the lock screen's own needs, and turning the computer off. */
export const LOCKED_ALLOWS: ReadonlySet<string> = new Set(['lock.state', 'lock.unlock', 'lock.forgot', 'machine.state', 'machine.power', 'machine.screenOff', 'machine.people', 'machine.switchPerson', 'machine.openSettings']);
