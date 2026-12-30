import { baseName } from '@harness/core';

/*
 * An outside agent's own step (Claude Code, Codex, Copilot, Hermes), in the
 * words every other step on a receipt uses: "Edited 3 files", "Ran the
 * tests", "Read README.md" -- never `acp:claude-code/Write`.
 *
 * Every outside agent reports a call the same way (runtime acp.ts
 * `startCall`): server `acp:<agent>`, tool its own name for the call or the
 * protocol's kind for it (edit, delete, move, execute, read, search, fetch,
 * think, other), and arguments with the agent's own title, the command, the
 * paths and the diff. This reads those, so one table serves every agent.
 * Nothing here decides anything; it is only what is shown.
 */

/** The protocol's kinds, and the names agents give their own calls, as one of those kinds. */
const KIND_OF: Record<string, string> = {
  // The protocol's own kinds.
  edit: 'edit', delete: 'delete', move: 'move', execute: 'execute', read: 'read', search: 'search', fetch: 'fetch', think: 'think',
  // Claude Code's tool names (claude-agent-acp).
  write: 'edit', multiedit: 'edit', notebookedit: 'edit', bash: 'execute', bashoutput: 'read', killshell: 'execute', grep: 'search', glob: 'search', ls: 'read',
  webfetch: 'fetch', websearch: 'websearch', todowrite: 'plan', task: 'helper', agent: 'helper', exitplanmode: 'plan',
  // Codex, Copilot and Hermes names that reach the step.
  apply_patch: 'edit', write_file: 'edit', patch: 'edit', edit_file: 'edit', str_replace: 'edit', create: 'edit',
  shell: 'execute', exec_command: 'execute', terminal: 'execute', run_command: 'execute', powershell: 'execute',
  read_file: 'read', view: 'read', search_files: 'search', web_search: 'websearch', todo: 'plan',
};

/** A command, by what it is for: the few everybody recognises, else "a command". */
const COMMANDS: Array<[RegExp, string]> = [
  [/(^|[\s;&|/])(npm|pnpm|yarn|bun)\b[^;&|]*?\s(run\s+)?test(?![-\w])|(^|[\s;&|/])(npx\s+)?(vitest|jest|mocha|playwright\s+test)\b|(^|[\s;&|/])(pytest|tox)\b|python3?\s+-m\s+(pytest|unittest)\b|(cargo|go|dotnet|mvn|gradle|mix|swift|deno)\s+test\b|(^|[\s;&|/])(rspec|phpunit)\b|make\s+(test|check)\b/i, 'Ran the tests'],
  [/(^|[\s;&|/])(npm|pnpm|yarn|bun)\s+(run\s+)?(lint|format|typecheck)\b|(^|[\s;&|/])(eslint|prettier|ruff|black|biome|tsc\s+--noEmit|clippy)\b/i, 'Checked the code'],
  [/(^|[\s;&|/])(npm|pnpm|yarn|bun)\s+(run\s+)?build\b|(cargo|go|dotnet|swift)\s+build\b|(^|[\s;&|/])(make|tsc|vite\s+build|next\s+build|gradle\s+build|mvn\s+(package|compile))\b/i, 'Built the project'],
  [/(^|[\s;&|/])(npm|pnpm|yarn|bun)\s+(install|i|add|ci)\b|(^|[\s;&|/])(pip3?|uv\s+pip|poetry)\s+(install|add)\b|cargo\s+add\b|go\s+get\b|bundle\s+install\b/i, 'Installed packages'],
  [/(^|[\s;&|/])git\s+commit\b/i, 'Saved a commit'],
  [/(^|[\s;&|/])git\s+push\b/i, 'Pushed the changes'],
  [/(^|[\s;&|/])git\s+(status|diff|log|show)\b/i, 'Looked at the changes'],
];

interface OutsideArgs {
  title?: string | null;
  command?: string | null;
  paths?: string[];
  diff?: string;
  input?: Record<string, unknown> | null;
}

function argsOf(json: string | undefined): OutsideArgs {
  try {
    const v = JSON.parse(json ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as OutsideArgs) : {};
  } catch {
    return {};
  }
}

/** The command a call ran, from wherever the agent put it. */
function commandOf(a: OutsideArgs): string | null {
  const raw = a.command ?? a.input?.command ?? a.input?.cmd;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && raw.every((x) => typeof x === 'string')) return raw.join(' ');
  return null;
}

/** The files a call was about: its paths, else the files its diff names. */
function filesOf(a: OutsideArgs): string[] {
  const out = new Set<string>();
  for (const p of a.paths ?? []) if (typeof p === 'string' && p.trim()) out.add(p.trim());
  if (out.size === 0 && typeof a.diff === 'string') {
    for (const m of a.diff.matchAll(/^\+\+\+ (?:b\/)?(.+)$/gm)) if (m[1] && m[1] !== '/dev/null') out.add(m[1].trim());
  }
  return [...out];
}

/** "README.md", or "3 files". */
function which(files: readonly string[], none: string): string {
  if (files.length === 0) return none;
  if (files.length === 1) return baseName(files[0]!) || none;
  return `${files.length} files`;
}

/** Whether the diff only adds files: "Created", not "Edited". */
function onlyNewFiles(diff: string | undefined): boolean {
  if (!diff) return false;
  const olds = [...diff.matchAll(/^--- (.+)$/gm)].map((m) => m[1]!.trim());
  return olds.length > 0 && olds.every((o) => o === '/dev/null');
}

/** The agent's id in a step's server, `acp:claude-code` -> `claude-code`; null for any other server. */
export function outsideAgentOfServer(server: string | null | undefined): string | null {
  const m = /^acp:([A-Za-z0-9-]+)/.exec(server ?? '');
  return m ? m[1]! : null;
}

/**
 * The step in plain words, past tense. Null when the server is not an
 * outside agent's, so the caller says it its usual way.
 */
export function outsideStepLabel(call: { server: string; tool: string; argsJson?: string }): string | null {
  if (!outsideAgentOfServer(call.server)) return null;
  const a = argsOf(call.argsJson);
  const tool = call.tool.trim();
  // One of its own connectors' tools is said as that app's (`outsideMcpTool`, by the caller).
  if (outsideMcpTool(call)) return null;
  const kind = KIND_OF[tool.toLowerCase()] ?? 'other';
  const files = filesOf(a);
  switch (kind) {
    case 'edit':
      if (onlyNewFiles(a.diff) || tool.toLowerCase() === 'write' || tool.toLowerCase() === 'create') {
        return files.length > 1 ? `Created ${files.length} files` : `Created ${which(files, 'a file')}`;
      }
      return `Edited ${which(files, 'a file')}`;
    case 'delete':
      return `Deleted ${which(files, 'a file')}`;
    case 'move':
      return `Moved ${which(files, 'a file')}`;
    case 'execute': {
      const command = commandOf(a) ?? '';
      for (const [re, said] of COMMANDS) if (re.test(command)) return said;
      return 'Ran a command';
    }
    case 'read':
      return `Read ${which(files, 'a file')}`;
    case 'search':
      return 'Searched the files';
    case 'fetch':
      return 'Read a web page';
    case 'websearch':
      return 'Searched the web';
    case 'plan':
      return 'Updated its plan';
    case 'helper':
      return 'Asked a helper agent';
    case 'think':
      return 'Thought it through';
    default:
      return 'Used one of its own tools';
  }
}

/**
 * One of the agent's own connectors' tools (`mcp__github__create_issue`, the
 * spelling Claude Code and others use), split; null for any other call.
 */
export function outsideMcpTool(call: { server: string; tool: string; argsJson?: string }): { server: string; tool: string } | null {
  if (!outsideAgentOfServer(call.server)) return null;
  for (const v of [call.tool, argsOf(call.argsJson).title ?? '']) {
    const m = /^mcp__([A-Za-z0-9_-]+?)__([A-Za-z0-9_.-]+)$/.exec(v.trim());
    if (m) return { server: m[1]!, tool: m[2]! };
  }
  return null;
}

/**
 * The agent's own step for a call to one of Lobstack's tools
 * (`mcp__lobstack-a1b2c3__remember`): the same call is on the run again, as
 * the step Lobstack's gate recorded when it ran it, so the receipt shows it
 * once.
 */
export function isEchoOfOurTool(call: { server: string; tool: string; argsJson?: string }): boolean {
  if (!outsideAgentOfServer(call.server)) return false;
  const title = (argsOf(call.argsJson).title ?? '').trim();
  return [call.tool, title].some((v) => /^(mcp__)?lobstack-[0-9a-f]{6}(__|\/|\.|:)/.test(v.trim()));
}

/**
 * The one more line under an outside agent's step: the file, or the command,
 * as the agent gave it. Null when it has neither.
 */
export function outsideStepDetail(call: { server: string; tool: string; argsJson?: string }): string | null {
  if (!outsideAgentOfServer(call.server)) return null;
  const a = argsOf(call.argsJson);
  const command = commandOf(a);
  if (command) return command.length > 120 ? `${command.slice(0, 119).trimEnd()}…` : command;
  const files = filesOf(a);
  if (files.length > 1) return files.map((f) => baseName(f)).slice(0, 4).join(', ') + (files.length > 4 ? ` and ${files.length - 4} more` : '');
  return null;
}
