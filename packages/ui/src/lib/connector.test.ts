import { describe, expect, it } from 'vitest';
import type { Connector } from '@harness/core';
import { readConnector } from './connector.js';

const NOW = Date.parse('2026-09-27T12:00:00Z');

function connector(patch: Partial<Connector>): Connector {
  return {
    id: 'con_1',
    workspaceId: 'ws_1',
    kind: 'http-mcp',
    label: 'Remote',
    transport: 'http',
    configJson: '{}',
    credentialRef: null,
    status: 'ready',
    statusMessage: null,
    checkOutcome: null,
    checkedAt: null,
    createdAt: '2026-09-01T00:00:00Z',
    ...patch,
  };
}

describe('readConnector', () => {
  /* The bug this replaces: `status: ready` printed a green "Ready" on a row
     nothing had ever contacted. */
  it('never shows green for a connector that has not been checked', () => {
    const r = readConnector(connector({ status: 'ready', statusMessage: 'Set up. Not checked yet.' }), NOW);
    expect(r.tone).not.toBe('ok');
    expect(r.headline).toBe('Not checked yet');
    expect(r.tested).toBe('Never tested');
  });

  it('keeps the three outcomes apart', () => {
    const at = '2026-09-27T11:55:00Z';
    expect(readConnector(connector({ checkOutcome: 'reachable', checkedAt: at }), NOW)).toMatchObject({
      headline: 'Reachable',
      tone: 'ok',
    });
    expect(
      readConnector(connector({ status: 'error', checkOutcome: 'auth_failed', checkedAt: at }), NOW),
    ).toMatchObject({ headline: 'Auth failed', tone: 'bad' });
    expect(
      readConnector(connector({ status: 'error', checkOutcome: 'unreachable', checkedAt: at }), NOW),
    ).toMatchObject({ headline: 'Unreachable', tone: 'bad' });
  });

  it('says how old the verdict is', () => {
    const r = readConnector(
      connector({ checkOutcome: 'reachable', checkedAt: '2026-09-25T12:00:00Z' }),
      NOW,
    );
    expect(r.tested).toBe('Last tested: 2 days ago');
  });
});
