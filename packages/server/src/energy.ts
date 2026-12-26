/**
 * Agents and the battery. Two rules, kept for the person and not a workspace:
 *
 *   low    below 20% and not plugged in, a new job waits for power. What is
 *          already running finishes.
 *   awake  the computer doesn't go to sleep while an agent works, when it is
 *          plugged in.
 *
 * The battery is only looked at when one of these needs to know.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { EnergyRules, EnergyState } from '@harness/core';
import type { ComputerDriver } from './computer/index.js';
import { log } from './logger.js';
import { readJson, writeJson } from './smallFile.js';

export const LOW = 20;
type Battery = EnergyState['battery'];

export const isLow = (b: Battery): boolean => b !== null && !b.plugged && b.percent < LOW;

export class Energy {
  rules: EnergyRules;
  private holding: ChildProcess | null = null;
  private seen: { at: number; battery: Battery } | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly file: string | null,
    private readonly computer: ComputerDriver | null,
    /** How many jobs are running, in every open workspace. */
    private readonly working: () => number = () => 0,
    private readonly everyMs = 30_000,
  ) {
    const saved = readJson<Partial<EnergyRules>>(file) ?? {};
    this.rules = { low: saved.low === 'go' ? 'go' : 'pause', awake: saved.awake !== false };
  }

  set(change: Partial<EnergyRules>): void {
    this.rules = { ...this.rules, ...change };
    writeJson(this.file, this.rules);
    void this.look();
  }

  /** Never throws: a computer that can't say has no battery to wait for. */
  async battery(freshMs = 60_000): Promise<Battery> {
    if (!this.computer) return null;
    if (this.seen && Date.now() - this.seen.at < freshMs) return this.seen.battery;
    const battery = await this.computer.more.energy().then((e) => e.battery, () => null);
    this.seen = { at: Date.now(), battery };
    return battery;
  }

  /** Before a turn begins (runtime multiplex.ts). Returns once there is power, or rejects when the job is stopped. */
  async ready(stopped: AbortSignal): Promise<void> {
    while (this.rules.low === 'pause' && isLow(await this.battery(this.everyMs / 2))) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(done, this.everyMs);
        function done(): void {
          stopped.removeEventListener('abort', off);
          resolve();
        }
        function off(): void {
          clearTimeout(t);
          reject(stopped.reason);
        }
        if (stopped.aborted) return off();
        stopped.addEventListener('abort', off, { once: true });
      });
    }
  }

  start(): void {
    if (!this.computer?.more.awake || this.timer) return;
    this.timer = setInterval(() => void this.look(), this.everyMs);
    this.timer.unref();
  }

  /** Hold the computer awake, or let it go. */
  async look(): Promise<void> {
    const wanted = this.rules.awake && this.working() > 0;
    /* A computer without a battery is always plugged in. */
    const b = wanted ? await this.battery(5 * 60_000) : null;
    const hold = wanted && (b === null || b.plugged);
    if (hold && !this.holding) {
      const how = this.computer?.more.awake;
      if (!how) return;
      const child = spawn(how.file, how.args, { windowsHide: true, stdio: 'ignore', env: { ...process.env, ...how.env, LOB_PARENT: String(process.pid) } });
      child.on('error', (err) => log().warn('energy', 'the computer could not be kept awake', { err }));
      child.on('exit', () => {
        if (this.holding === child) this.holding = null;
      });
      this.holding = child;
    } else if (!hold) this.letGo();
  }

  private letGo(): void {
    this.holding?.kill();
    this.holding = null;
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.letGo();
  }
}
