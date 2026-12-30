import { globMatches, toolKey, type ApprovalRule, type Bot } from '@harness/core';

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

/** Whether a rule could match some call to this server's tool: same or any server, a tool that matches or none, any condition. */
function couldCover(r: ApprovalRule, server: string, tool: string): boolean {
  if (r.kind && r.kind !== 'mcp') return false;
  if (r.server && r.server.toLowerCase() !== server.toLowerCase()) return false;
  if (r.tool && r.tool !== '*' && !globMatches(r.tool, tool)) return false;
  return true;
}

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
    /*
     * Changing an existing switch keeps its place in the order; a new one goes
     * first -- but never above a stricter rule that could cover the same tool.
     * The first rule that matches decides, so an Allow put above "Post message
     * on Slack to #general -- Don't allow" quietly approved posts to #general,
     * a rule the person wrote and could not see being overruled (the switch
     * read "preset decides", since it only looks at rules with no condition).
     */
    const stricter = (r: ApprovalRule): boolean =>
      setting === 'allow' ? r.decision === 'ask' || r.decision === 'deny' : r.decision === 'deny';
    let floor = 0;
    rules.forEach((r, i) => {
      if (stricter(r) && couldCover(r, server, tool)) floor = i + 1;
    });
    const at = Math.max(was >= 0 ? Math.min(was, rules.length) : 0, floor);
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

/**
 * "Ask first for everything on <app>", for one agent: the bulk change
 * Settings › Permissions offers on a group (UI polish, 2026-12-08).
 *
 * It only ever makes the agent stricter. Every unconditional Allow or Ask
 * about this server -- the per-tool switches a big connector piles up, a
 * `list_*` glob -- is replaced by ONE rule, "Anything on <app> — Ask". Don't
 * allow rules and rules with a condition (a path, a channel) stay exactly as
 * they were, and the new rule goes below any Don't allow that could cover the
 * same calls, so a refusal is never turned into a question. Tools turned off
 * stay off. Money, publishing and the other hard stops ask whatever the rules
 * say (core approvalRules.ts), so nothing here can loosen them.
 *
 * `replaced` is how many rules the one rule stands in for, for the
 * confirmation's sentence. Returns null when there is nothing to change.
 */
export function askFirstOnServer(bot: Perms, server: string): { approvalRules: ApprovalRule[]; replaced: number } | null {
  const rules = bot.approvalRules ?? [];
  const same = (r: ApprovalRule): boolean => (r.server ?? '').toLowerCase() === server.toLowerCase();
  const loose = (r: ApprovalRule): boolean =>
    same(r) && (r.decision === 'allow' || r.decision === 'ask') && !r.when?.path && !r.when?.channel && (r.kind === null || r.kind === 'mcp');
  const id = `server_${server}_ask`;
  const already = rules.some((r) => r.id === id || (loose(r) && r.decision === 'ask' && (r.tool === null || r.tool === '*')));
  const replaced = rules.filter((r) => loose(r) && r.id !== id).length;
  const allows = rules.some((r) => loose(r) && r.decision === 'allow');
  if (already && !allows && replaced <= 1) return null;
  const kept = rules.filter((r) => !loose(r));
  let floor = 0;
  kept.forEach((r, i) => {
    if (r.decision === 'deny' && (r.kind === null || r.kind === 'mcp') && (r.server === null || same(r))) floor = i + 1;
  });
  const rule: ApprovalRule = { id, kind: 'mcp', server, tool: null, decision: 'ask' };
  return { approvalRules: [...kept.slice(0, floor), rule, ...kept.slice(floor)], replaced };
}
