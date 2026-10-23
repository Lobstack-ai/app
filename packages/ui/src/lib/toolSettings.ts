import { toolKey, type ApprovalRule, type Bot } from '@harness/core';

/**
 * One connector tool's switch on one agent: Allow, Ask, Off, or nothing (the
 * rules and the preset decide).
 *
 * Not a second store. Allow and Ask ARE approval rules -- the exact rule for
 * this server and tool, with no condition -- so the switch and the rules list
 * can never disagree: change one and the other shows it. Off is the bot's
 * `toolsOff`, which takes the tool out of the agent's toolset.
 */
export type ToolSetting = 'allow' | 'ask' | 'off' | null;

type Perms = Pick<Bot, 'approvalRules' | 'toolsOff'>;

const exact = (r: ApprovalRule, server: string, tool: string): boolean =>
  r.server === server && r.tool === tool && !r.when?.path && !r.when?.channel && (r.kind === null || r.kind === 'mcp');

export function toolSetting(bot: Perms, server: string, tool: string): ToolSetting {
  if ((bot.toolsOff ?? []).includes(toolKey(server, tool))) return 'off';
  const rule = (bot.approvalRules ?? []).find((r) => exact(r, server, tool));
  if (!rule) return null;
  return rule.decision === 'deny' ? 'off' : rule.decision;
}

/** The rules and tools-off after setting one tool. A new Allow or Ask goes first: it is the most specific rule there is. */
export function withToolSetting(bot: Perms, server: string, tool: string, setting: ToolSetting): Required<Perms> {
  const key = toolKey(server, tool);
  const rules = (bot.approvalRules ?? []).filter((r) => !exact(r, server, tool));
  const off = (bot.toolsOff ?? []).filter((t) => t !== key);
  if (setting === 'off') return { approvalRules: rules, toolsOff: [...off, key] };
  if (setting === 'allow' || setting === 'ask') {
    const was = (bot.approvalRules ?? []).findIndex((r) => exact(r, server, tool));
    const rule: ApprovalRule = { id: `tool_${server}_${tool}`, kind: 'mcp', server, tool, decision: setting, source: 'tools' };
    // Changing an existing switch keeps its place in the order; a new one goes first.
    const at = was >= 0 ? Math.min(was, rules.length) : 0;
    return { approvalRules: [...rules.slice(0, at), rule, ...rules.slice(at)], toolsOff: off };
  }
  return { approvalRules: rules, toolsOff: off };
}

/** How many of a server's tools are switched each way, for the line under a connector. */
export function toolCounts(bot: Perms, server: string, tools: readonly string[]): { allow: number; ask: number; off: number } {
  const out = { allow: 0, ask: 0, off: 0 };
  for (const t of tools) {
    const s = toolSetting(bot, server, t);
    if (s) out[s]++;
  }
  return out;
}
