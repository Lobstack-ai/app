/**
 * A run kept on disk while it goes, so it can carry on after the app closes:
 *
 *   <dir>/runs/<agent>.<conversation>.jsonl
 *
 * The first line is what it started from. Then one line per thing that
 * happened, and, before anything that changes something outside, a line saying
 * it is about to. A `starting` with nothing after it is the one case nobody can
 * know: the app closed in the middle. It is never done again by itself. The
 * program is told that it isn't known, and stops there.
 *
 * It holds what the program read, mail included, so it is the person's alone
 * (0600) and is deleted the moment the run ends.
 */

import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import type { Act, Entry } from './language.js';
import type { ProgramInput } from './program.js';

export interface RunStart extends ProgramInput {
  v: 1;
  /** The program's name. */
  name: string;
  /** The message that started it. */
  prompt: string;
  /** Who and what started it, for the daemon to start it again. */
  origin: unknown;
  /** ISO time. */
  at: string;
}

export const NOT_KNOWN =
  'Lobstack closed while this was happening, so it isn’t known whether it went through. It wasn’t done again. Check before you start this over.';

type Line = { start: RunStart } | { did: Entry } | { starting: Act };

const ID = /^[A-Za-z0-9_-]{1,80}$/;

function runsDir(dir: string): string {
  return join(dir, 'runs');
}

export class RunFile {
  private constructor(private readonly file: string) {}

  static for(dir: string, botId: string, threadId: string): RunFile {
    if (!ID.test(botId) || !ID.test(threadId)) throw new Error('refusing to build a path from an unexpected id');
    return new RunFile(join(runsDir(dir), `${botId}.${threadId}.jsonl`));
  }

  /** Runs that never ended, by whose they are. */
  static unfinished(dir: string): Array<{ botId: string; threadId: string; run: RunFile }> {
    if (!existsSync(runsDir(dir))) return [];
    return readdirSync(runsDir(dir)).flatMap((f) => {
      const [botId, threadId, ext, ...more] = f.split('.');
      return botId && threadId && ext === 'jsonl' && !more.length && ID.test(botId) && ID.test(threadId) ? [{ botId, threadId, run: RunFile.for(dir, botId, threadId) }] : [];
    });
  }

  begin(start: RunStart): void {
    this.end();
    mkdirSync(join(this.file, '..'), { recursive: true, mode: 0o700 });
    this.write([{ start }], true);
  }

  did(entries: readonly Entry[]): void {
    if (entries.length) this.write(entries.map((did) => ({ did })), false);
  }

  /** On the disk itself before it returns: this is the line that keeps a payment from being made twice. */
  starting(before: readonly Entry[], act: Act): void {
    this.write([...before.map((did) => ({ did })), { starting: act }], true);
  }

  end(): void {
    rmSync(this.file, { force: true });
  }

  /** What it started from and everything that happened, or null when there is nothing to carry on. */
  read(): { start: RunStart; journal: Entry[] } | null {
    if (!existsSync(this.file)) return null;
    let start: RunStart | null = null;
    const journal: Entry[] = [];
    let open: Act | null = null;
    for (const text of readFileSync(this.file, 'utf8').split('\n')) {
      if (!text) continue;
      let line: Line;
      try {
        line = JSON.parse(text) as Line;
      } catch {
        break; // Half a line: the app closed while writing it. Nothing after it counts.
      }
      if ('start' in line) start = line.start;
      else if ('starting' in line) open = line.starting;
      else {
        journal.push(line.did);
        open = null;
      }
    }
    if (!start || start.v !== 1) return null;
    if (open) journal.push({ ...open, ok: false, known: false, error: NOT_KNOWN });
    return { start, journal };
  }

  private write(lines: readonly Line[], sure: boolean): void {
    const text = lines.map((l) => `${JSON.stringify(l)}\n`).join('');
    if (!sure) return appendFileSync(this.file, text, { mode: 0o600 });
    const fd = openSync(this.file, 'a', 0o600);
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
}
