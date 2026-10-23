import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ApprovalRule, AutonomyGrant, Bot } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { ApprovalRulesEditor, RuleForm, moveRule, putRule, type RuleServer } from './ApprovalRules.js';
import { ruleServersFor } from '../lib/ruleServers.js';

const servers: RuleServer[] = [
  { server: 'slack', label: 'Slack', tools: ['post_message', 'list_channels'] },
  { server: 'stripe-hosted', label: 'Stripe', tools: ['create_refund'], money: true },
];

const rules: ApprovalRule[] = [
  { id: 'a', kind: 'mcp', server: 'slack', tool: 'post_message', when: { channel: 'finance' }, decision: 'allow' },
  { id: 'b', kind: 'mcp', server: 'stripe-hosted', tool: 'create_refund', decision: 'ask', source: 'tools' },
  { id: 'c', kind: 'write', server: null, tool: null, when: { path: { prefix: 'reports', outside: true } }, decision: 'deny' },
];

const grant: AutonomyGrant = {
  id: 'g1', botId: 'bot_1', fingerprint: 'write:builtin:reports/payouts.md', actionClass: 'file_edit', label: 'Edit `reports/payouts.md`',
  attendedOnly: false, grantedAt: new Date().toISOString(), grantedBy: null, expiresAt: null, improvementId: null, revokedAt: null, revokedReason: null, uses: 9,
};

const draw = (over: Partial<Parameters<typeof ApprovalRulesEditor>[0]> = {}): string =>
  renderToStaticMarkup(
    <ApprovalRulesEditor rules={rules} onChange={() => undefined} policy="ask_on_write" who="Ledger" servers={servers} grants={[grant]} {...over} />,
  );

describe('the approval rules list', () => {
  it('reads as sentences, in order, then what it earned, then the preset', () => {
    const html = draw();
    const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const order = ['Post message on Slack to #finance', 'Create refund on Stripe', 'Change files outside reports/', 'Edit reports/payouts.md', 'Everything else'];
    let at = -1;
    for (const words of order) {
      const next = text.indexOf(words);
      expect(next, words).toBeGreaterThan(at);
      at = next;
    }
    expect(text).toContain('Allow');
    expect(text).toContain('Ask');
    expect(text).toContain('Don’t allow');
    expect(text).toContain('Everything else — Ask before it changes anything');
  });

  it('Allow is gold, and nothing is red', () => {
    const html = draw();
    expect(html).toContain('rule__pill--allow');
    expect(html).not.toMatch(/danger|red/i);
  });

  it('says when an Allow cannot take effect, and where a rule came from', () => {
    const html = draw({ rules: [{ id: 'x', kind: 'mcp', server: 'stripe-hosted', tool: 'create_refund', decision: 'allow' }, rules[1]!] });
    expect(html).toContain('moves money always ask first');
    expect(html).toContain('Set from Stripe’s tools below');
  });

  it('earned permissions sit in the list with Revoke; without them it still draws', () => {
    expect(draw()).toContain('Revoke');
    expect(draw()).toContain('used 9 times');
    expect(draw({ grants: null })).not.toContain('Revoke');
  });

  it('every rule can be moved, edited and removed by name', () => {
    const html = draw();
    for (const n of [1, 2, 3]) {
      expect(html).toContain(`aria-label="Move rule ${n} up"`);
      expect(html).toContain(`aria-label="Edit rule ${n}"`);
      expect(html).toContain(`aria-label="Remove rule ${n}"`);
    }
  });

  it('says "agent", never "bot"', () => {
    const text = draw().replace(/<[^>]+>/g, ' ');
    expect(text).not.toMatch(/\bbots?\b/i);
  });
});

describe('editing the list', () => {
  it('moves a rule one place, and not past either end', () => {
    expect(moveRule(rules, 1, -1).map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(moveRule(rules, 1, 1).map((r) => r.id)).toEqual(['a', 'c', 'b']);
    expect(moveRule(rules, 0, -1)).toBe(rules);
    expect(moveRule(rules, 2, 1)).toBe(rules);
  });

  it('a saved rule replaces itself, a new one goes last', () => {
    const edited = { ...rules[0]!, decision: 'ask' as const };
    expect(putRule(rules, edited)[0]?.decision).toBe('ask');
    expect(putRule(rules, { ...edited, id: 'n' }).map((r) => r.id)).toEqual(['a', 'b', 'c', 'n']);
  });

  it('the form shows the sentence that will be saved', () => {
    const html = renderToStaticMarkup(<RuleForm initial={rules[2]} servers={servers} onSave={() => undefined} onCancel={() => undefined} />);
    expect(html).toContain('Change files outside reports/');
    expect(html).toContain('Save rule');
    // A file rule is not about a connector: no "On" or tool field.
    expect(html).not.toContain('aria-label="Tool name"');
  });

  it('a connector rule offers the tools it has and a channel', () => {
    const html = renderToStaticMarkup(<RuleForm initial={rules[0]} servers={servers} onSave={() => undefined} onCancel={() => undefined} />);
    expect(html).toContain('<option value="post_message">');
    expect(html).toContain('aria-label="Channel"');
    expect(html).toContain('Post message on Slack to #finance');
  });
});

describe('what a rule can be about', () => {
  it('the connectors the agent has, by their service name, and the browser', async () => {
    const t = new FixtureTransport();
    const boot = await t.request('system.bootstrap', {} as never);
    const ledger = boot.bots.find((b: Bot) => b.id === 'bot_ledger')!;
    const list = ruleServersFor(ledger, boot.connectors, await t.request('connector.catalog', {}));
    expect(list.map((s) => s.label)).toEqual(['Slack', 'Stripe', 'The web browser']);
    expect(list.find((s) => s.server === 'stripe-hosted')).toMatchObject({ money: true });
    expect(list.find((s) => s.server === 'stripe-hosted')?.tools).toContain('create_payment_link');
  });
});

describe('a connector’s tools on an agent', () => {
  it('each tool has Allow, Ask and Off, the current one marked, Off struck through', async () => {
    const { ToolRow, ruleNote } = await import('./ConnectorTools.js');
    const off = renderToStaticMarkup(<ToolRow tool="create_payment_link" setting="off" onSet={() => undefined} />);
    expect(off).toContain('Create payment link');
    expect(off).toContain('is-off');
    expect(off).toMatch(/aria-checked="true"[^>]*>Off</);
    const none = renderToStaticMarkup(<ToolRow tool="list_customers" setting={null} byRule="Rule 3: Allow" onSet={() => undefined} />);
    expect(none).not.toContain('aria-checked="true"');
    expect(none).toContain('Rule 3: Allow');
    // The note says which rule a tool with no switch meets.
    expect(ruleNote({ approvalRules: [{ id: 'x', kind: 'mcp', server: 'stripe', tool: 'list_*', decision: 'allow' }] }, 'stripe', 'list_customers')).toBe('Rule 1: Allow');
    expect(ruleNote({ approvalRules: [] }, 'stripe', 'list_customers')).toBeNull();
  });
});
