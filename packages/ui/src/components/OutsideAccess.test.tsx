import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OutsideAccessView } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { OutsideAccessPanel } from './OutsideAccess.js';

/** "Use from another app" in an agent's Permissions (server outsideMcp.ts). */

const base: OutsideAccessView = {
  botId: 'bot_ops',
  on: false,
  hint: null,
  createdAt: null,
  lastUsedAt: null,
  lastClient: null,
  available: true,
  command: '/opt/lobstack/node',
  script: '/home/me/.lobstack/outside-apps/lobstack-mcp.cjs',
};
const render = (view: OutsideAccessView, key: string | null = null, app: 'claude-code' | 'codex' = 'claude-code') =>
  renderToStaticMarkup(
    <OutsideAccessPanel botId="bot_ops" name="Ops" view={view} shownKey={key} app={app} onApp={() => {}} busy={false} copied={false} onMake={() => {}} onTurnOff={() => {}} onCopy={() => {}} />,
  );
// The visible text of static markup, read one character at a time (no regex sanitising): a tag is skipped and an
// entity decoded in the same scan, so a decoded '<' is only ever text and never starts a tag.
const ENTITIES: Record<string, string> = { '&#x27;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&amp;': '&' };
const text = (html: string) => {
  let out = '';
  for (let i = 0; i < html.length; i++) {
    const c = html[i];
    if (c === '<') {
      const end = html.indexOf('>', i);
      if (end === -1) break;
      i = end;
    } else if (c === '&') {
      const end = html.indexOf(';', i);
      const entity = end === -1 ? '' : html.slice(i, end + 1);
      if (entity in ENTITIES) {
        out += ENTITIES[entity];
        i = end;
      } else out += c;
    } else out += c;
  }
  return out;
};

describe('Use from another app', () => {
  it('off: says what it does in plain words, with one button', () => {
    const html = render(base);
    expect(text(html)).toContain('Let an agent on this computer, like Claude Code or Codex, work as Ops');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(text(html)).toContain('Make a key');
    // Not an approval, so not gold: the ordinary accent button (calm.test.ts guards gold).
    expect(html).toContain('btn btn--primary');
  });

  it('just made: the setup carries the key once, with an amber warning to copy it now', () => {
    const view = { ...base, on: true, hint: 'AbCd', createdAt: new Date().toISOString() };
    const html = render(view, 'lsa_secretAbCd');
    expect(text(html)).toContain('claude mcp add --env LOBSTACK_AGENT_KEY=lsa_secretAbCd --transport stdio --scope user lobstack-ops -- /opt/lobstack/node');
    expect(html).toContain('oa__warn');
    expect(text(html)).toContain('Copy it now.');
    expect(text(html)).toContain('Key ending AbCd');
    expect(text(html)).toContain('Not used yet.');
    expect(text(html)).toContain('Turn off');
  });

  it('later: a placeholder, never the key, and who used it last', () => {
    const view = { ...base, on: true, hint: 'AbCd', createdAt: new Date().toISOString(), lastUsedAt: new Date().toISOString(), lastClient: 'Codex' };
    const html = render(view, null, 'codex');
    expect(text(html)).toContain('LOBSTACK_AGENT_KEY = "<your key>"');
    expect(text(html)).toContain('tool_timeout_sec = 3600');
    expect(text(html)).toMatch(/Last used .+ by Codex\./);
    expect(html).not.toContain('Copy it now.');
  });

  it('says so, in amber not red, when the way in could not open', () => {
    const html = render({ ...base, available: false, command: null, script: null });
    expect(text(html)).toContain('Restart Lobstack to try again.');
    expect(html).not.toMatch(/danger|error/);
    expect(html).not.toContain('<button');
  });

  it('the fixtures make a key once and turn it off', async () => {
    const t = new FixtureTransport();
    const before = await t.request('outsideAccess.get', { botId: 'bot_x' });
    expect(before).not.toHaveProperty('key');
    const made = await t.request('outsideAccess.create', { botId: 'bot_y' });
    expect(made.key).toMatch(/^lsa_/);
    expect(made.on).toBe(true);
    const off = await t.request('outsideAccess.revoke', { botId: 'bot_y' });
    expect(off.on).toBe(false);
  });
});
