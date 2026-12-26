import type { PackEntry, PackImportSummary, PackItemKind } from '@harness/core';

/** What is in a file of agents, in words. */

const KIND_WORD: Record<PackItemKind, [string, string]> = {
  bot: ['agent', 'agents'],
  skill: ['skill', 'skills'],
  template: ['template', 'templates'],
  knowledge: ['knowledge page', 'knowledge pages'],
  routine: ['schedule', 'schedules'],
  trigger: ['event', 'events'],
  connector: ['app', 'apps'],
};

export const KIND_TAG: Record<PackItemKind, string> = {
  bot: 'Agent',
  skill: 'Skill',
  template: 'Template',
  knowledge: 'Knowledge',
  routine: 'Schedule',
  trigger: 'Event',
  connector: 'App',
};

/** "2 bots and 3 skills". */
export function countWords(entries: readonly PackEntry[]): string {
  const counts = new Map<PackItemKind, number>();
  for (const e of entries) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const parts = [...counts.entries()].map(([k, n]) => `${n} ${KIND_WORD[k][n === 1 ? 0 : 1]}`);
  if (parts.length <= 1) return parts[0] ?? 'nothing';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The lines Readiness will show once this is in: what a person here still has to do. */
export function afterLines(summary: PackImportSummary): string[] {
  const lines = summary.needs.map((n) => n.line);
  for (const name of summary.repoBots) lines.push(`${name} works on a repository: pick yours`);
  if (summary.switchedOff.length > 0) {
    const n = summary.switchedOff.length;
    lines.push(
      n === 1
        ? `${summary.switchedOff[0]} arrives switched off. Turn it on when you want it to run here.`
        : `${n} schedules and events arrive switched off. Turn them on when you want them to run here.`,
    );
  }
  for (const slug of summary.missingSkills) lines.push(`No skill called ${slug} is here or in the library`);
  return lines;
}
