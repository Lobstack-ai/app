import { describe, expect, it } from 'vitest';
import type { ConnectorCatalogEntry } from '@harness/core';
import { BROKERS, connecting, findListed, LISTED } from './markets.js';

const entry = (kind: string, status: 'available' | 'requested', pendingNote?: string) => ({ kind, status, ...(pendingNote ? { pendingNote } : {}) }) as ConnectorCatalogEntry;
const broker = (name: string) => BROKERS.find((b) => b.name === name)!;

describe('markets', () => {
  it('carries no price anywhere', () => {
    expect(JSON.stringify(LISTED)).not.toMatch(/\$|price/i);
  });
  it('only offers to connect what really can be', () => {
    const catalog = [entry('coinbase', 'available'), entry('robinhood', 'requested', 'No read-only sign-in.')];
    expect(connecting(broker('Coinbase'), catalog)).toEqual({ can: 'ready', kind: 'coinbase' });
    expect(connecting(broker('Robinhood'), catalog)).toEqual({ can: 'not', why: 'No read-only sign-in.' });
    expect(connecting(broker('Kraken'), catalog).can).toBe('not');
  });
  it('finds by symbol or name', () => {
    expect(findListed('gold').map((l) => l.s)).toEqual(['XAU']);
    expect(findListed('  ')).toEqual([]);
  });
});
