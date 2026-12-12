import { describe, expect, it } from 'vitest';
import { outsideSetup, serverName, shellQuote } from './outsideConfig.js';

const input = {
  agentId: 'bot_ops',
  agentName: 'Ops Lead',
  command: '/Applications/Lobstack.app/Contents/Resources/daemon/runtime/bin/node',
  script: '/Users/me/Library/Application Support/Lobstack/outside-apps/lobstack-mcp.cjs',
  key: 'lsa_abc-DEF_123',
};

describe('outside app setup', () => {
  it('names the server after the agent', () => {
    expect(serverName('Ops Lead')).toBe('lobstack-ops-lead');
    expect(serverName('Zoë')).toBe('lobstack-zoe');
    expect(serverName('!!!')).toBe('lobstack');
  });

  it('quotes a path with spaces for the shell, and leaves a plain one alone', () => {
    expect(shellQuote('/usr/bin/node')).toBe('/usr/bin/node');
    expect(shellQuote('/a b/c')).toBe('"/a b/c"');
    expect(shellQuote('$HOME"x')).toBe('"\\$HOME\\"x"');
  });

  it('Claude Code: --env, then another option before the name, then -- and the command', () => {
    const s = outsideSetup('claude-code', input);
    expect(s.text).toBe(
      'claude mcp add --env LOBSTACK_AGENT_KEY=lsa_abc-DEF_123 --transport stdio --scope user lobstack-ops-lead -- ' +
        '/Applications/Lobstack.app/Contents/Resources/daemon/runtime/bin/node "/Users/me/Library/Application Support/Lobstack/outside-apps/lobstack-mcp.cjs" --agent bot_ops',
    );
  });

  it('Codex: a config.toml table with a long tool timeout', () => {
    const s = outsideSetup('codex', { ...input, command: 'C:\\Lobstack\\node.exe' });
    expect(s.lang).toBe('toml');
    expect(s.text.split('\n')).toEqual([
      '[mcp_servers.lobstack-ops-lead]',
      'command = "C:\\\\Lobstack\\\\node.exe"',
      'args = ["/Users/me/Library/Application Support/Lobstack/outside-apps/lobstack-mcp.cjs", "--agent", "bot_ops"]',
      'env = { LOBSTACK_AGENT_KEY = "lsa_abc-DEF_123" }',
      'tool_timeout_sec = 3600',
    ]);
  });

  it('OpenClaw: the agent in the environment, so no argument looks like an option', () => {
    const s = outsideSetup('openclaw', input);
    expect(s.text).toContain('--env LOBSTACK_AGENT_ID=bot_ops --env LOBSTACK_AGENT_KEY=lsa_abc-DEF_123');
    expect(s.text).not.toContain('--arg --agent');
  });

  it('Cursor and any MCP app: an mcpServers block; the key only in env, never in args', () => {
    for (const app of ['cursor', 'other'] as const) {
      const parsed = JSON.parse(outsideSetup(app, input).text) as { mcpServers: Record<string, { command: string; args: string[]; env: Record<string, string> }> };
      const server = parsed.mcpServers['lobstack-ops-lead']!;
      expect(server.args).toEqual([input.script, '--agent', 'bot_ops']);
      expect(server.env).toEqual({ LOBSTACK_AGENT_KEY: 'lsa_abc-DEF_123' });
    }
  });

  it('shows a placeholder when the key is not in hand', () => {
    expect(outsideSetup('codex', { ...input, key: null }).text).toContain('"<your key>"');
  });
});
