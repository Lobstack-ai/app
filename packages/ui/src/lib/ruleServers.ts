import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { Bot, Connector, ConnectorCatalogEntry, Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { BROWSER_SERVER, type RuleServer } from '../components/ApprovalRules.js';

/**
 * The tools each connector reported the last time somebody checked it, for
 * this window's life. The daemon does not keep that list (a check is a
 * button, not a cache), so the agent's tool list starts from the catalogue's
 * examples and becomes the real list once "Check its tools" has run here.
 */
const live = new Map<Id, string[]>();
const listeners = new Set<() => void>();
let version = 0;

export function rememberLiveTools(connectorId: Id, tools: readonly string[]): void {
  live.set(connectorId, [...tools]);
  version++;
  for (const l of listeners) l();
}

export function liveToolsFor(connectorId: Id): string[] | null {
  return live.get(connectorId) ?? null;
}

function useLiveVersion(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
    () => version,
  );
}

/** A connector's name without the account after it: "GitHub", not "GitHub — northwind". */
export function shortLabel(c: Connector, entry?: ConnectorCatalogEntry): string {
  return entry?.label ?? c.label.split(' — ')[0] ?? c.label;
}

/** The tools to show for one connector on one agent: live, else examples, plus any a rule or switch already names. */
export function toolsForConnector(c: Connector, entry: ConnectorCatalogEntry | undefined, bot: Pick<Bot, 'approvalRules' | 'toolsOff'>): {
  tools: string[];
  isLive: boolean;
} {
  const reported = liveToolsFor(c.id);
  const named = [
    ...(bot.approvalRules ?? []).filter((r) => r.server === c.kind && r.tool && !/[*?]/.test(r.tool)).map((r) => r.tool!),
    ...(bot.toolsOff ?? []).filter((t) => t.startsWith(`${c.kind}/`)).map((t) => t.slice(c.kind.length + 1)),
  ];
  const base = reported ?? entry?.sampleTools ?? [];
  return { tools: [...new Set([...base, ...named])], isLive: reported !== null };
}

export function ruleServersFor(
  bot: Pick<Bot, 'connectorIds' | 'approvalRules' | 'toolsOff'>,
  connectors: readonly Connector[],
  catalog: readonly ConnectorCatalogEntry[],
): RuleServer[] {
  const out: RuleServer[] = [];
  const seen = new Set<string>();
  for (const c of connectors) {
    if (!bot.connectorIds.includes(c.id) || seen.has(c.kind)) continue;
    seen.add(c.kind);
    const entry = catalog.find((e) => e.kind === c.kind);
    out.push({
      server: c.kind,
      label: shortLabel(c, entry),
      tools: toolsForConnector(c, entry, bot).tools,
      ...(entry?.money ? { money: true } : {}),
      ...(entry?.risk === 'publishes' ? { publishes: true } : {}),
    });
  }
  if (!seen.has(BROWSER_SERVER.server)) out.push(BROWSER_SERVER);
  return out;
}

export function useRuleServers(bot: Pick<Bot, 'connectorIds' | 'approvalRules' | 'toolsOff'>): RuleServer[] {
  const state = useAppState();
  const actions = useActions();
  const v = useLiveVersion();
  // Money and publishing come from the catalogue, which is fetched on first need.
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);
  return useMemo(
    () => ruleServersFor(bot, state.connectors, state.catalog),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bot.connectorIds, bot.approvalRules, bot.toolsOff, state.connectors, state.catalog, v],
  );
}
