import { describe, expect, it } from 'vitest';
import type { ComputerDriver } from './computer/index.js';
import { Energy, isLow } from './energy.js';

const computer = (b: { percent: number; plugged: boolean } | null): ComputerDriver => ({ more: { awake: null, energy: async () => ({ battery: b && { ...b, charging: false, minutes: null, health: null, cycles: null } }) } }) as unknown as ComputerDriver;

describe('agents on battery', () => {
  it('is low only under 20% and not plugged in', () => {
    const b = { charging: false, minutes: null, health: null, cycles: null };
    expect([isLow({ ...b, percent: 19, plugged: false }), isLow({ ...b, percent: 20, plugged: false }), isLow({ ...b, percent: 5, plugged: true }), isLow(null)]).toEqual([true, false, false, false]);
  });
  it('lets a job begin at once when there is power, or no battery at all', async () => {
    for (const b of [null, { percent: 80, plugged: false }, { percent: 3, plugged: true }]) await new Energy(null, computer(b)).ready(new AbortController().signal);
    await new Energy(null, null).ready(new AbortController().signal);
  });
  it('holds a job until the computer is plugged in', async () => {
    const now = { percent: 9, plugged: false };
    const e = new Energy(null, computer(now), () => 0, 20);
    let began = false;
    const job = e.ready(new AbortController().signal).then(() => (began = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(began).toBe(false);
    now.plugged = true;
    await job;
    expect(began).toBe(true);
  });
  it('stops waiting when the job is stopped or the rule is turned off', async () => {
    const e = new Energy(null, computer({ percent: 9, plugged: false }), () => 0, 20);
    const stop = new AbortController();
    const job = e.ready(stop.signal);
    stop.abort(new Error('Stopped'));
    await expect(job).rejects.toThrow('Stopped');
    e.set({ low: 'go' });
    await e.ready(new AbortController().signal);
  });
});
