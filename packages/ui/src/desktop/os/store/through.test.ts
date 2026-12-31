import { describe, expect, it } from 'vitest';
import type { Connector, ConnectorCatalogEntry } from '@harness/core';
import { appItems } from '../../../lib/appsCatalog.js';

/** Brandon, 2026-12-31: no "Soon". The Store shows what a person can connect today, and how. */
const entry = (kind: string, o: Partial<ConnectorCatalogEntry> = {}): ConnectorCatalogEntry =>
  ({ kind, label: kind, blurb: `${kind}.`, transport: 'http', fields: [], sampleTools: [], category: 'work', auth: 'signin', examples: [], status: 'requested', useCases: ['sales'], risk: 'reads', tier: 'standard', ...o }) as ConnectorCatalogEntry;

describe('what the Store lists', () => {
  const catalog = [entry('open', { status: 'available' }), entry('by-zapier', { through: 'zapier' }), entry('shut')];
  it('leaves out what nobody can connect, and keeps what another app reaches', () => {
    expect(appItems(catalog, []).map((a) => [a.key, a.soon])).toEqual([['open', false], ['by-zapier', false]]);
  });
  it('keeps one somebody already connected, whatever happened to it since', () => {
    const mine = [{ id: 'c1', kind: 'shut' }] as Connector[];
    expect(appItems(catalog, mine).find((a) => a.key === 'shut')?.connectorId).toBe('c1');
  });
});
