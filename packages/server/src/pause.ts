/**
 * Every agent on this computer, paused by the person.
 *
 * Paused is a wait, not a stop: a turn asked for doesn't begin, and one that
 * is going holds before its next model call or tool (runtime multiplex.ts
 * `Pause`). Schedules and events don't fire (routines.ts, triggers). It is
 * kept on disk, so it is still so after a restart. Turned off, everything
 * goes on from where it was.
 *
 * What it can't reach: a model call or a tool already under way finishes, and
 * an outside agent's own program thinks on until it next asks for something.
 */
import { readJson, writeJson } from './smallFile.js';

export class AgentPause {
  private paused: boolean;
  private readonly waiting = new Set<() => void>();

  constructor(private readonly file: string | null) {
    this.paused = readJson<{ on?: boolean }>(file)?.on === true;
  }
  get on(): boolean {
    return this.paused;
  }

  /** False when it was so already. */
  set(on: boolean): boolean {
    if (on === this.paused) return false;
    writeJson(this.file, { on });
    this.paused = on;
    if (!on) for (const go of [...this.waiting]) go();
    return true;
  }

  over = async (stopped: AbortSignal): Promise<void> => {
    while (this.paused) {
      await new Promise<void>((resolve, reject) => {
        const go = (): void => {
          this.waiting.delete(go);
          stopped.removeEventListener('abort', off);
          resolve();
        };
        const off = (): void => {
          this.waiting.delete(go);
          reject(stopped.reason);
        };
        if (stopped.aborted) return off();
        stopped.addEventListener('abort', off, { once: true });
        this.waiting.add(go);
      });
    }
  };
}
