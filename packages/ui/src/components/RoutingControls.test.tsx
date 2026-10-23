import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelDescriptor, RoutingConstraints } from '@harness/core';
import { RoutingLimits, describeLimits } from './RoutingControls.js';

const m = (id: string, name: string, tier: ModelDescriptor['tier'] = 'balanced'): ModelDescriptor => ({
  id,
  name,
  tier,
  inputUsdPerMTok: 1,
  outputUsdPerMTok: 5,
  cachedInputUsdPerMTok: 0.1,
});
const MODELS: ModelDescriptor[] = [
  { ...m('auto', 'Nex 1'), router: true },
  m('claude-sonnet-5', 'Claude Sonnet 5'),
  m('gpt-6-luna', 'GPT-6 Luna', 'light'),
  m('grok-4.7', 'Grok 4.7'),
  m('deepseek-v4', 'DeepSeek V4'),
];

function render(props: Partial<Parameters<typeof RoutingLimits>[0]> = {}): string {
  return renderToStaticMarkup(
    <RoutingLimits scope="workspace" value={null} engine="lobstack" models={MODELS} onChange={() => undefined} {...props} />,
  );
}

describe('routing limits', () => {
  it('offers the four US model companies and nothing else', () => {
    const html = render({ value: { models: ['claude-sonnet-5'] } });
    for (const co of ['Anthropic', 'OpenAI', 'Google', 'xAI']) expect(html).toContain(co);
    expect(html).toContain('US model companies only');
    // A model from any other company is never offered, even when the engine lists it.
    expect(html).toContain('Claude Sonnet 5');
    expect(html).not.toContain('DeepSeek');
  });

  it('says the Gateway is checked after the call, and your own key before it', () => {
    expect(render()).toContain('The Gateway can’t be told this yet');
    expect(render({ engine: 'byok' })).toContain('Checked before each call');
  });

  it('switches off the fallback order and the price limit on Copilot, and says why', () => {
    const html = render({ engine: 'copilot' });
    expect(html).toContain('Copilot keeps one model for the whole conversation');
    expect(html).toContain('Copilot is a subscription with no price per call');
    expect(html).not.toContain('Try another model');
  });

  it('shows an agent what it inherits, and switches off what the workspace does not allow', () => {
    const inherited: RoutingConstraints = { companies: ['anthropic', 'openai'], fallback: ['claude-sonnet-5'], maxCallUsd: 0.25 };
    const html = render({ scope: 'agent', inherited });
    expect(html).toContain('The workspace allows: Anthropic, OpenAI · falls back to Claude Sonnet 5 · up to $0.25 a call.');
    expect(html).toContain('can narrow that, never widen it');
    const xai = html.slice(html.lastIndexOf('<label', html.indexOf('>xAI<')), html.indexOf('>xAI<'));
    expect(xai).toContain('disabled');
    expect(xai).not.toContain('checked');
    expect(html).toContain('Uses the workspace’s order: Claude Sonnet 5.');
    expect(html).toContain('0 keeps the workspace’s limit.');
  });

  it('offers downgrade or refuse once there is a price limit', () => {
    const html = render({ value: { maxCallUsd: 0.1, overLimit: 'refuse' } });
    expect(html).toContain('Use a cheaper model that fits');
    expect(html).toContain('Don’t send it');
    expect(html).toContain('the app enforces it');
  });

  it('sums limits up in a line', () => {
    expect(describeLimits(null)).toBeNull();
    expect(describeLimits({ companies: ['anthropic'], models: ['a', 'b'], maxCallUsd: 0.005, overLimit: 'refuse' })).toBe(
      'Anthropic · 2 models · up to $0.005 a call, or not sent',
    );
  });
});
