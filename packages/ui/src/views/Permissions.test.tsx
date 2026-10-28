import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Bot, Connector } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { PermissionsView, permissionCell } from './Permissions.js';
import { SETTINGS_SECTIONS } from './Settings.js';

async function fixture() {
  const t = new FixtureTransport();
  const boot = await t.request('system.bootstrap', {} as never);
  const catalog = await t.request('connector.catalog', {});
  return { bots: boot.bots as Bot[], connectors: boot.connectors as Connector[], catalog };
}

describe('Settings → Permissions', () => {
  it('is a part of Settings, named in Title Case', () => {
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
