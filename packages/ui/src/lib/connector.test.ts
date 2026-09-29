import { describe, expect, it } from 'vitest';
import type { Connector } from '@harness/core';
import { readConnector, toolLabel } from './connector.js';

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
  it('marks an old Browser connector as built in, whatever its last check said', () => {
    const r = readConnector(connector({ kind: 'browser', checkOutcome: 'unreachable', status: 'error' }), NOW);
    expect(r.headline).toBe('Built in now');
    expect(r.fix).toBe('Built in now — you can remove this.');
    expect(r.tone).toBe('quiet');
  });

  /* The bug this replaces: `status: ready` printed a green "Ready" on a row
     nothing had ever contacted. */
  it('never shows green for a connector that has not been checked', () => {
    const r = readConnector(connector({ status: 'ready', statusMessage: 'Set up. Not checked yet.' }), NOW);
    expect(r.tone).not.toBe('ok');
    expect(r.headline).toBe('Not tested yet');
    expect(r.fix).toBeNull();
    expect(r.tested).toBe('Never tested');
  });

  it('keeps the three outcomes apart', () => {
    const at = '2026-09-27T11:55:00Z';
    expect(readConnector(connector({ checkOutcome: 'reachable', checkedAt: at }), NOW)).toMatchObject({
      headline: 'Connected',
      tone: 'ok',
      fix: null,
    });
    expect(
      readConnector(connector({ status: 'error', checkOutcome: 'auth_failed', checkedAt: at }), NOW),
    ).toMatchObject({ headline: 'Sign-in refused', tone: 'bad' });
    expect(
      readConnector(connector({ status: 'error', checkOutcome: 'unreachable', checkedAt: at }), NOW),
    ).toMatchObject({ headline: 'Can’t reach it', tone: 'bad' });
  });

  it('says how old the verdict is', () => {
    const r = readConnector(
      connector({ checkOutcome: 'reachable', checkedAt: '2026-09-25T12:00:00Z' }),
      NOW,
    );
    expect(r.tested).toBe('Last tested: 2 days ago');
  });
});

describe('what to do about a connector', () => {
  it('gives every failing state one sentence of what to change', () => {
    for (const outcome of ['auth_failed', 'unreachable', 'misconfigured'] as const) {
      const r = readConnector(connector({ status: 'error', checkOutcome: outcome }), NOW);
      expect(r.fix, outcome).toBeTruthy();
    }
  });
});

describe('toolLabel', () => {
  it.each([
    ['create_issue', 'Create issue'],
    ['list-collections', 'List collections'],
    ['browser_navigate', 'Navigate'],
    ['get_pr_diff', 'Get PR diff'],
    ['execute_sql', 'Execute SQL'],
    ['listProjects', 'List projects'],
  ])('%s reads as %s', (raw, label) => {
    expect(toolLabel(raw)).toBe(label);
  });
});
