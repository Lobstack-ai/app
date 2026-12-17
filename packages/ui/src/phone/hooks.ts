import { useEffect, useMemo, useRef, useState } from 'react';
import { botReadiness, botRuntime, type DevicesList, type HomeOverview } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, knownRepos, presenceFor, type AppState } from '../state/store.js';
import { workMark, workName, workspaceRuntime, type RuntimeRow } from '../lib/runtimes.js';

/**
 * Data the phone screens read on arrival, through the same actions the
 * desktop calls. In P8 the same calls are answered from the synced cache.
 */

/** `home.overview`, read again shortly after anything live moves (as the desktop's Home does). */
export function useOverview(): HomeOverview | null {
  const state = useAppState();
  const actions = useActions();
  const [data, setData] = useState<HomeOverview | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!state.ready) return undefined;
    const mine = ++seq.current;
    const t = setTimeout(() => {
      void actions.homeOverview().then((d) => {
        if (d && mine === seq.current) setData(d);
      });
    }, 0);
    return () => clearTimeout(t);
  }, [actions, state.ready, state.presence, state.pendingApprovals, state.workspace?.id]);
  return data;
}

/** The account's devices, or null while they load. */
export function useDevices(): DevicesList | null {
  const actions = useActions();
  const state = useAppState();
  const [list, setList] = useState<DevicesList | null>(null);
  useEffect(() => {
    if (!state.ready) return undefined;
    let live = true;
    void actions.listDevices().then((d) => {
      if (live) setList(d);
    });
    return () => {
      live = false;
    };
  }, [actions, state.ready]);
  return list;
}

/** Agents that cannot work until something is fixed: counted as the desktop's Home counts them. */
export function cantWorkCount(state: AppState): number {
  const ids = new Set<string>();
  for (const bot of state.bots) {
    if (bot.archived) continue;
    const presence = presenceFor(state, bot.id);
    if (presence.budgetPaused) ids.add(bot.id);
    const blocked = botReadiness({
      bot,
      auth: state.auth,
      models: state.models,
      repos: knownRepos(state),
      connectors: state.connectors,
      presence,
    }).some((i) => i.level === 'block');
    if (blocked) ids.add(bot.id);
  }
  return ids.size;
}

export function useCantWork(): number {
  const state = useAppState();
  return useMemo(
    () => cantWorkCount(state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.bots, state.auth, state.models, state.repos, state.reposLoaded, state.connectors, state.presence],
  );
}

/**
 * What an agent runs on, as the phone says it beside its name: "on Lobstack",
 * "on Claude" (lib/runtimes.ts, the same words as the desktop's Who does the
 * work, its approvals and its receipts).
 */
export function runtimeOf(state: AppState, botId: string | null): { runtime: string | null; name: string; mark: RuntimeRow['mark'] } {
  const bot = botById(state, botId);
  const runtime = bot ? botRuntime(bot) : null;
  const own = workspaceRuntime(state.engine, state.provider);
  return { runtime, name: workName(runtime, state.models, own), mark: workMark(runtime, state.models, own) };
}
