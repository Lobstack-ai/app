import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Connector } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { PermissionsView, permissionCell } from './Permissions.js';
import { SETTINGS_SECTIONS } from './settings/sections.js';

async function fixture() {
  const t = new FixtureTransport();
  const boot = await t.request('system.bootstrap', {} as never);
  const catalog = await t.request('connector.catalog', {});
  return { bots: boot.bots as Bot[], connectors: boot.connectors as Connector[], catalog };
}

describe('Settings → Permissions', () => {
  it('is a part of Settings, named for what it answers', () => {
    expect(SETTINGS_SECTIONS.find((t) => t.id === 'permissions')?.label).toBe('Permissions');
  });

  it('agents by connectors, with each agent’s preset, rules and cap', async () => {
    const f = await fixture();
    const html = renderToStaticMarkup(<PermissionsView {...f} spent={() => 1.5} onOpen={() => undefined} />);
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('Ledger');
    expect(text).toContain('Ask about everything');
    expect(text).toContain('then 4 rules');
    expect(text).toContain('$15.00');
    expect(text).toContain('this month');
    expect(text).toContain('Slack');
    expect(text).toContain('Stripe');
    expect(text).toContain('2 rules · 1 off');
    expect(html).not.toMatch(/danger/);
    expect(text).not.toMatch(/\bbots?\b/i);
  });

  it('a cell says whether the agent has the connector, and what is set on it', async () => {
    const f = await fixture();
    const ledger = f.bots.find((b) => b.id === 'bot_ledger')!;
    const stripe = f.connectors.find((c) => c.kind === 'stripe-hosted')!;
    const github = f.connectors.find((c) => c.kind === 'github')!;
    expect(permissionCell(ledger, stripe)).toEqual({ given: true, rules: 2, off: 1 });
    expect(permissionCell(ledger, github).given).toBe(false);
  });

  it('each agent’s name opens its rules', async () => {
    const f = await fixture();
    const html = renderToStaticMarkup(<PermissionsView {...f} spent={() => 0} onOpen={() => undefined} />);
    expect(html).toMatch(/<button[^>]*class="linkish perms__agent"[^>]*>Ledger<\/button>/);
  });
});

describe('Settings → Permissions, grouped (2026-12-08)', () => {
  const rules = (server: string, n: number, decision: 'allow' | 'ask' | 'deny' = 'allow') =>
    Array.from({ length: n }, (_, i) => ({ id: `tool_${server}_t${i}`, kind: 'mcp' as const, server, tool: `get_thing_${i}`, decision, source: 'tools' as const }));
  const bots = [
    { id: 'b1', name: 'Pitch Deck Builder', approvalRules: [...rules('higgsfield', 40), ...rules('higgsfield', 12, 'ask').map((r, i) => ({ ...r, id: `a${i}`, tool: `update_${i}` }))] },
    { id: 'b2', name: 'Content', approvalRules: [...rules('slack', 3), { id: 'd', kind: 'mcp' as const, server: 'slack', tool: 'delete_message', decision: 'deny' as const }] },
  ];
  const label = (s: string): string => ({ higgsfield: 'Higgsfield', slack: 'Slack' })[s] ?? s;

  it('groups hundreds of rows into one line per app, biggest first, with counts', async () => {
    const { groupPermissions, countsLine } = await import('./PermissionGroups.js');
    const g = groupPermissions(bots, label);
    expect(g.map((x) => [x.label, x.total])).toEqual([
      ['Higgsfield', 52],
      ['Slack', 4],
    ]);
    expect(countsLine(g[0]!.counts)).toBe('40 allowed · 12 ask first');
    // The group already names the app; a row does not repeat it.
    expect(g[0]!.subs[0]!.rules[0]!.subject).toBe('Get thing 0');
  });

  it('groups by agent too, and search and the filter narrow it', async () => {
    const { groupPermissions } = await import('./PermissionGroups.js');
    expect(groupPermissions(bots, label, { by: 'agent' }).map((x) => x.label)).toEqual(['Pitch Deck Builder', 'Content']);
    expect(groupPermissions(bots, label, { query: 'update' })[0]!.total).toBe(12);
    expect(groupPermissions(bots, label, { query: 'content slack' })[0]!.total).toBe(4);
    const never = groupPermissions(bots, label, { decision: 'deny' });
    expect(never.map((x) => [x.label, x.total])).toEqual([['Slack', 1]]);
  });

  it('says each agent on an app in one plain sentence', async () => {
    const { subSentence } = await import('./PermissionGroups.js');
    expect(subSentence('Pitch Deck Builder', { allow: 40, ask: 12, deny: 0 })).toBe('Pitch Deck Builder goes ahead on 40 tools and asks first on 12.');
    expect(subSentence('Content', { allow: 1, ask: 0, deny: 2 })).toBe('Content goes ahead on 1 tool and never does 2.');
  });

  it('renders folded, with a search, a filter and no red', async () => {
    const { PermissionGroups } = await import('./PermissionGroups.js');
    const html = renderToStaticMarkup(
      <PermissionGroups bots={bots as unknown as Bot[]} serverLabel={label} onOpen={() => undefined} onBulk={async () => true} />,
    );
    expect(html).toContain('Find a permission');
    expect(html).toContain('Higgsfield');
    expect(html).toContain('52 rules');
    expect(html).toContain('aria-expanded="false"');
    // Folded: no tool rows until a group is opened.
    expect(html).not.toContain('Get thing 0');
    expect(html).not.toMatch(/danger/);
  });
});
