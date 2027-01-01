import { doingOf } from '../lib/programAsk.js';
import { dollarsIn } from '@harness/core';
import { useEffect, useMemo, useState } from 'react';
import { botRuntime, MAKER_NAME, makeWord, parseMakeTarget, type Approval, type Bot, type BotWalletView, type DevicesList, type DeviceView, type LedgerRun, type RunSummary, type RunTimeline } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor, type AppState } from '../state/store.js';
import { humanTool, splitToolId } from '../lib/toolNames.js';
import { workName, workspaceRuntime } from '../lib/runtimes.js';
import { formatClock } from '../lib/format.js';
import { asksTo, askQuestion, isOnline, paymentFacts } from '../phone/words.js';
import { useDevices } from '../phone/hooks.js';
import { useExtras } from './nav.js';

/** What the phone's screens read, through the same requests as the computer's windows. */

export interface Computers {
  /** Null while the account's devices are being read. */
  list: readonly DeviceView[];
  known: boolean;
  online: number;
  /** The computer the agents are on, as you named it. */
  here: string;
}

const RANK = (d: DeviceView): number => (d.current ? 0 : isOnline(d) ? 1 : 2);

export function computersOf(devices: DevicesList | null, phone: boolean): Computers {
  const list = (devices?.devices ?? []).filter((d) => d.kind !== 'phone' && d.kind !== 'browser').sort((a, b) => RANK(a) - RANK(b));
  const here = list.find((d) => d.current) ?? list.find((d) => isOnline(d)) ?? list[0];
  return { list, known: list.length > 0, online: list.filter((d) => d.current || isOnline(d)).length, here: here?.name ?? (phone ? 'Your computer' : 'This computer') };
}

export function useComputers(): Computers {
  const devices = useDevices();
  const { phone } = useExtras();
  return useMemo(() => computersOf(devices, phone), [devices, phone]);
}

/** "3 computers online", "1 of 2 computers online", and what to say with no account to ask. */
export function onlineLine(c: Computers, connected: boolean): string {
  if (!connected) return 'Not connected';
  if (!c.known) return 'Your computer is online';
  const n = c.list.length;
  if (n === 1) return c.online === 1 ? 'Your computer is online' : 'Your computer is offline';
  return c.online === n ? `${n} computers online` : `${c.online} of ${n} computers online`;
}

/** Each agent's money, for the agents that have a wallet. Null while it is being read. */
export function useWallets(): BotWalletView[] | null {
  const state = useAppState();
  const actions = useActions();
  const [wallets, setWallets] = useState<BotWalletView[] | null>(null);
  const ids = state.bots.filter((b) => !b.archived).map((b) => b.id).join();
  useEffect(() => {
    if (!state.ready) return undefined;
    let live = true;
    void Promise.all((ids ? ids.split(',') : []).map((botId) => actions.transport.request('wallet.get', { botId }).catch(() => null))).then((all) => {
      if (live) setWallets(all.filter((w): w is BotWalletView => w !== null && w.wallet !== null));
    });
    return () => {
      live = false;
    };
  }, [actions, ids, state.ready]);
  return wallets;
}

/** The dollars in an agent's wallet, wherever they are; nothing when none of it could be read. */
export const usdOf = (v: BotWalletView): number | null => dollarsIn(v.on);

export const usd = (v: number): string => `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const plainUsd = (v: number): string => usd(v).replace('.00', '');

/** What an agent is doing, in a few words, and its dot. */
export function saying(state: AppState, bot: Bot, job?: string | undefined): { words: string; color: string; busy: boolean } {
  const now = presenceFor(state, bot.id);
  const asks = state.pendingApprovals.filter((a) => a.botId === bot.id);
  if (now.budgetPaused) return { words: 'Paused, over its budget', color: 'var(--t3)', busy: false };
  if (asks.length > 0 || now.pendingApprovals > 0) {
    const about = asks.length > 1 ? `${asks.length} things` : asks[0] ? askShort(asks[0]) : null;
    return { words: about ? `Needs your approval · ${about}` : 'Needs your approval', color: 'var(--amber)', busy: false };
  }
  if (now.state === 'needs_you') return { words: 'Waiting for you', color: 'var(--amber)', busy: false };
  if (now.state === 'stuck') return { words: 'Stopped by a problem', color: 'var(--amber)', busy: false };
  if (now.state === 'working') return { words: job ? `Working · ${job}` : 'Working', color: 'var(--ok)', busy: true };
  return { words: 'Ready', color: 'var(--t3)', busy: false };
}

/** "Fly.io $240", "to change files": what a request is, beside "Needs your approval". */
function askShort(a: Approval): string {
  const money = paymentFacts(a);
  return money ? `${money.to} ${money.amount.replace('.00', '')}` : asksTo(a).replace(/^wants /, '');
}

/** An approval in the design's words: the sum and the question, or the question alone. */
export function askOf(a: Approval): { amount: string | null; question: string } {
  const does = doingOf(a);
  if (does) return { amount: null, question: does.title };
  return { amount: paymentFacts(a)?.amount ?? null, question: askQuestion(a) };
}

/** What a request is about, in words: the file, the app's own action. Nothing when all there is is an id. */
export function aboutOf(a: Pick<Approval, 'kind' | 'target'>): string | null {
  if (a.kind === 'mcp' || a.kind === 'custom_tool') {
    const making = parseMakeTarget(a.target);
    if (making) return `A ${makeWord(making.kind)}, made by ${MAKER_NAME[making.maker]}`;
    const tool = splitToolId(a.target);
    return tool ? humanTool(tool.server, tool.tool, 'ask').replace(/^Use /, '') : a.target;
  }
  if (a.kind === 'payment' || a.kind === 'shell' || a.kind === 'login' || a.kind === 'setup' || a.kind === 'trigger') return null;
  return a.target.replace(/^file:/, '') || null;
}

export type Said = 'yes' | 'no' | 'blocked' | 'alone';
/** What the person, or their rule, said in a job. Nothing yet while its record is being read. */
export function saidOf(t: RunTimeline | null | undefined): Said | null {
  if (!t) return null;
  const all = t.approvals ?? [];
  const by = all.filter((a) => a.decidedBy === 'person');
  if (by.some((a) => a.state === 'granted')) return 'yes';
  if (by.some((a) => a.state === 'denied')) return 'no';
  if (all.some((a) => a.decidedBy === 'policy' && a.state === 'denied')) return 'blocked';
  return 'alone';
}
export const SAID: Record<Said, readonly [words: string, look: string]> = {
  yes: ['You approved', 'ap'],
  no: ['You declined', 'no'],
  blocked: ['Blocked by your rule', 'bl'],
  alone: ['Allowed', 'ok'],
};

export const jobName = (r: Pick<LedgerRun, 'threadTitle' | 'prompt'>): string => r.threadTitle?.trim() || r.prompt.trim().split('\n')[0] || 'A job';

/** Finished jobs, newest first, and each one's own record as it arrives. */
export function useJobs(limit: number, botId?: string | undefined): { runs: LedgerRun[] | null; records: ReadonlyMap<string, RunTimeline>; more: boolean } {
  const state = useAppState();
  const actions = useActions();
  const [runs, setRuns] = useState<LedgerRun[] | null>(null);
  const [records, setRecords] = useState<ReadonlyMap<string, RunTimeline>>(new Map());
  const [more, setMore] = useState(false);
  useEffect(() => {
    if (!state.ready) return undefined;
    let live = true;
    void actions.ask('runs.ledger', { status: 'done', limit, ...(botId ? { botId } : {}) }).then(async (l) => {
      if (!live) return;
      const list = l?.runs ?? [];
      setRuns(list);
      setMore(l?.truncated ?? false);
      // Who said yes is in each one's record: a few at a time, so a long list never floods the service.
      for (let i = 0; i < list.length && live; i += 8) {
        const got = await Promise.all(list.slice(i, i + 8).map((r) => actions.ask('run.timeline', { runId: r.runId })));
        if (live) setRecords((had) => new Map([...had, ...got.flatMap((t, k) => (t ? [[list[i + k]!.runId, t] as const] : []))]));
      }
    });
    return () => {
      live = false;
    };
  }, [actions, limit, botId, state.ready, state.presence, state.activeWorkspaceId]);
  return { runs, records, more };
}

/** "9:12" today, "Yesterday", "Dec 20" before. */
export function whenShort(iso: string | null, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return formatClock(iso);
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Each working agent's newest job, by its conversation's title. */
export function jobsNow(working: readonly RunSummary[]): Map<string, string> {
  const jobs = new Map<string, string>();
  for (const r of working) {
    const title = r.threadTitle.trim() || r.run.prompt.trim();
    if (title && !jobs.has(r.run.botId)) jobs.set(r.run.botId, title);
  }
  return jobs;
}

/** What an agent thinks with, by name. */
export function useModelName(bot: Bot | undefined): string {
  const state = useAppState();
  return workName(bot ? botRuntime(bot) : null, state.models, workspaceRuntime(state.engine, state.provider));
}
