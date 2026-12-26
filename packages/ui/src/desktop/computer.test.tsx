import { describe, expect, it } from 'vitest';
import type { ComputerState } from '@harness/core';
import { after } from './machine.js';
import { pinProblem } from './os/settings/Computer.js';
import { moneyText, placeName } from './os/wallet/Money.js';
import { LOCK_AFTER, lockAfter, setLockAfter } from './idle.js';

const now: ComputerState = { platform: 'win32', wifi: { on: true, ssid: 'Home' }, bluetooth: { on: true, connected: ['Mouse'], canSet: true }, sound: { level: 40, muted: false }, brightness: null };

describe('this computer’s controls', () => {
  it('shows a change at once, and nothing this computer does not have', () => {
    expect(after(now, { wifi: false }).wifi).toEqual({ on: false, ssid: null });
    expect(after(now, { bluetooth: false }).bluetooth).toEqual({ on: false, connected: [], canSet: true });
    expect(after(now, { volume: 70 }).sound).toEqual({ level: 70, muted: false });
    expect(after(now, { muted: true }).sound).toEqual({ level: 40, muted: true });
    expect(after(now, { brightness: 10 }).brightness).toBeNull();
    expect(after({ ...now, wifi: null }, { wifi: true }).wifi).toBeNull();
  });

  it('says what is wrong with a new PIN before it is sent', () => {
    expect(pinProblem('4839', '4839')).toBe('A PIN is six digits');
    expect(pinProblem('123456', '123456')).toContain('easy to guess');
    expect(pinProblem('483920', '483921')).toContain('don’t match');
    expect(pinProblem('483920', '483920')).toBeNull();
  });

  it('never locks by itself until it is asked to', () => {
    expect(lockAfter()).toBe('0');
    expect(LOCK_AFTER[0]).toEqual(['0', 'Never']);
    setLockAfter('5'); // no storage here: nothing breaks
  });
});

describe('money, in words', () => {
  const nameOf = (id: string): string => (id === 'b1' ? 'Ledger' : '?');
  it('names each place and never hides which coin', () => {
    expect(placeName({ who: 'me' }, nameOf)).toBe('your wallet');
    expect(placeName({ who: 'agent', botId: 'b1' }, nameOf)).toBe('Ledger');
    expect(placeName({ who: 'address', address: '0x1D96F2f6BeF1202E4Ce1Ff6Dad0c2CB002861d3e' }, nameOf)).toBe('0x1D96…1d3e');
    expect(moneyText({ kind: 'usd', amount: '12.5' })).toBe('$12.50');
    expect(moneyText({ kind: 'fees', amount: '0.5' })).toBe('0.5 MON');
  });
});
