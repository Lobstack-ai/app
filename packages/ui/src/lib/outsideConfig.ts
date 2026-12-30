/**
 * The copy-paste setup for "Use this agent from another app" (server
 * outsideMcp.ts), one per outside app. Each was checked against the app's own
 * documentation on 2026-12-09:
 *
 * - Claude Code: `claude mcp add [options] <name> -- <command> [args...]`, with
 *   `--env KEY=value`; another option must sit between `--env` and the name
 *   (code.claude.com/docs/en/mcp). `--scope user` keeps it in every project.
 * - Codex: a `[mcp_servers.<name>]` table in `~/.codex/config.toml` with
 *   `command`, `args`, `env`; `tool_timeout_sec` defaults to 60, too short
 *   for a call that waits on an approval card (developers.openai.com/codex/mcp).
 * - OpenClaw: `openclaw mcp add <name> --command … --arg … --env KEY=VALUE`
 *   (docs.openclaw.ai/cli/mcp). The agent id goes in an environment variable,
 *   so no argument starts with `--` where OpenClaw might read it as its own.
 * - Cursor and any other MCP app: `{"mcpServers": {"<name>": {"command",
 *   "args", "env"}}}`, in `~/.cursor/mcp.json` for Cursor (cursor.com/docs/mcp).
 *
 * The key travels in the environment (`LOBSTACK_AGENT_KEY`), never in the
 * arguments, where any program listing processes could read it.
 */

export const OUTSIDE_APPS = ['claude-code', 'codex', 'openclaw', 'cursor', 'other'] as const;
export type OutsideApp = (typeof OUTSIDE_APPS)[number];

export const OUTSIDE_APP_LABEL: Record<OutsideApp, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  openclaw: 'OpenClaw',
  cursor: 'Cursor',
  other: 'Any other MCP app',
};

const KEY_ENV = 'LOBSTACK_AGENT_KEY';
const AGENT_ENV = 'LOBSTACK_AGENT_ID';

export interface OutsideSetupInput {
  agentId: string;
  agentName: string;
  /** The app's own Node, and the door script. */
  command: string;
  script: string;
  /** The key, when it was just made; otherwise a placeholder is shown. */
  key: string | null;
}

export interface OutsideSetup {
  /** What the block is, for its bar: `shell`, `toml`, `json`. */
  lang: 'shell' | 'toml' | 'json';
  text: string;
  /** Where it goes, in one plain sentence. */
  where: string;
}

/** The server's name in the outside app: `lobstack-<agent>`, so two agents never share one. */
export function serverName(agentName: string): string {
  const slug = agentName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return slug ? `lobstack-${slug}` : 'lobstack';
}

/** A path or value for a POSIX shell or PowerShell: double quotes when it needs any. */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_./:=@%+-]+$/.test(value)) return value;
  return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
}

export function outsideSetup(app: OutsideApp, input: OutsideSetupInput): OutsideSetup {
  const name = serverName(input.agentName);
  const key = input.key ?? '<your key>';
  const args = [input.script, '--agent', input.agentId];
  switch (app) {
    case 'claude-code':
      return {
        lang: 'shell',
        where: 'Run this once in a terminal. It adds the server for every project.',
        text: `claude mcp add --env ${KEY_ENV}=${shellQuote(key)} --transport stdio --scope user ${name} -- ${[input.command, ...args].map(shellQuote).join(' ')}`,
      };
    case 'codex':
      return {
        lang: 'toml',
        where: 'Add this to ~/.codex/config.toml. The long tool timeout lets a call wait for your approval.',
        text: [
          `[mcp_servers.${name}]`,
          `command = ${JSON.stringify(input.command)}`,
          `args = [${args.map((a) => JSON.stringify(a)).join(', ')}]`,
          `env = { ${KEY_ENV} = ${JSON.stringify(key)} }`,
          'tool_timeout_sec = 3600',
        ].join('\n'),
      };
    case 'openclaw':
      return {
        lang: 'shell',
        where: 'Run this once in a terminal, with Lobstack open: OpenClaw checks the server before saving it.',
        text: `openclaw mcp add ${name} --command ${shellQuote(input.command)} --arg ${shellQuote(input.script)} --env ${AGENT_ENV}=${shellQuote(input.agentId)} --env ${KEY_ENV}=${shellQuote(key)}`,
      };
    case 'cursor':
    case 'other':
      return {
        lang: 'json',
        where:
          app === 'cursor'
            ? 'Add this to ~/.cursor/mcp.json.'
            : 'Most MCP apps take this shape. What matters is the command, its arguments and the key in the environment.',
        text: JSON.stringify({ mcpServers: { [name]: { command: input.command, args, env: { [KEY_ENV]: key } } } }, null, 2),
      };
  }
}
