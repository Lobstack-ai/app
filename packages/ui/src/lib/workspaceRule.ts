import { useSyncExternalStore } from 'react';
import type { Approval } from '@harness/core';

/** The rule for every agent that stopped this or had it asked, by name, or null. Written on the row by the service. */
export function workspaceRuleOf(a: Pick<Approval, 'detailJson'>): string | null {
  try {
    const d = JSON.parse(a.detailJson ?? '{}') as { workspaceRule?: unknown } | null;
    return typeof d?.workspaceRule === 'string' && d.workspaceRule ? d.workspaceRule : null;
  } catch {
    return null;
  }
}

/** A refused yes, said by the service when a rule is against it: the rule's name, or null. The words are the language's (`why` in Astac's rules.rs). */
export const ruleAgainst = (said: string): string | null => /^Your rule "(.+)" (?:doesn't allow this|couldn't be worked out)/.exec(said)?.[1] ?? null;

/* "See the Rule": which one Settings should open when it gets there. */
let wanted: string | null = null;
const told = new Set<() => void>();
export function wantRule(name: string | null): void {
  wanted = name;
  for (const f of told) f();
}
export const useWantedRule = (): string | null =>
  useSyncExternalStore(
    (f) => (told.add(f), () => told.delete(f)),
    () => wanted,
    () => null,
  );
