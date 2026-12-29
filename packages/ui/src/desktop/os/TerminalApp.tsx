import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TerminalInfo } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { terminalState, useTerminalState } from '../../lib/terminalState.js';
import { modelOf, useModels } from '../models.js';
import { AppIcon, G, p } from '../p.js';
import { WindowKeys } from '../parts.js';
import { AgentCommands, Shell } from '../term/Shell.js';
import { ShellPage } from '../term/LobstackShell.js';
import { useShell } from '../term/useShell.js';
import { useAsked } from '../windowAsk.js';
import { lastProject } from './CodeApp.js';

type Session = TerminalInfo & { scrollback?: string };
/** Every command agents run. Opened by `watch`, closed like any other tab. */
const FEED = 'agents';
let feedOpen = false;

/** Terminal: Lobstack Shell first, then this computer's own shells. */
export function TerminalApp({ front = true }: { front?: boolean }): JSX.Element {
  const t = useTerminalState();
  const state = useAppState();
  const actions = useActions();
  const models = useModels();
  const [shells, setShells] = useState<Session[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [feed, setFeed] = useState(feedOpen);
  const showFeed = useCallback((on: boolean): void => {
    feedOpen = on;
    setFeed(on);
    terminalState.setActive(on ? FEED : 'lobstack');
  }, []);

  /* The service's list is the record: a window opened again shows the same shells. */
  useEffect(() => {
    let live = true;
    actions.transport.request('terminal.list', {}).then(
      (got) => {
        if (!live) return;
        if (!got.available) setProblem('This build has no terminal of its own: a part of it did not load. Installing Lobstack again usually fixes it');
        // What Lobstack Code runs shows there, in its Output.
        setShells(got.terminals.filter((x) => !x.run));
        setLoaded(true);
      },
      (err: unknown) => {
        if (!live) return;
        setProblem(err instanceof Error ? err.message : String(err));
        setLoaded(true);
      },
    );
    const offs = [
      actions.listen('terminal.opened', ({ terminal }) => setShells((s) => (terminal.run || s.some((x) => x.terminalId === terminal.terminalId) ? s : [...s, terminal]))),
      actions.listen('terminal.closed', ({ terminalId }) => setShells((s) => s.filter((x) => x.terminalId !== terminalId))),
      actions.listen('terminal.exit', ({ terminalId, exitCode }) => setShells((s) => s.map((x) => (x.terminalId === terminalId ? { ...x, exited: true, exitCode } : x)))),
    ];
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, [actions]);

  /* A new shell opens where the conversation on screen works, when there is one. */
  const thread = state.view.kind === 'thread' ? state.thread : null;
  const bot = thread ? state.bots.find((b) => b.id === thread.botId) : undefined;
  const openNew = useCallback(
    async (show = true): Promise<void> => {
      try {
        const info = await actions.transport.request('terminal.open', { ...(thread && bot ? { botId: bot.id, threadId: thread.id } : {}), cols: 100, rows: 24 });
        setShells((s) => (s.some((x) => x.terminalId === info.terminalId) ? s : [...s, info]));
        if (show) terminalState.setActive(info.terminalId);
      } catch (err) {
        actions.store.toast('warn', err instanceof Error ? err.message : String(err));
      }
    },
    [actions, thread, bot],
  );

  /* One is ready beside Lobstack Shell from the start. */
  const started = useRef(false);
  const want = useRef(t.wantNew);
  useEffect(() => {
    if (!loaded || problem) return;
    if (t.wantNew !== want.current) {
      want.current = t.wantNew;
      started.current = true;
      void openNew();
    } else if (!started.current) {
      started.current = true;
      if (!shells.length) void openNew(false);
    }
  }, [loaded, problem, t.wantNew, shells.length, openNew]);

  const close = async (id: string): Promise<void> => {
    const i = shells.findIndex((s) => s.terminalId === id);
    if (t.active === id) terminalState.setActive(shells[i - 1]?.terminalId ?? 'lobstack');
    setShells((s) => s.filter((x) => x.terminalId !== id));
    await actions.transport.request('terminal.close', { terminalId: id }).catch(() => undefined);
  };
  /* `exit` closes the tab, as in any terminal. One that ended badly, or ran a log-in, stays to be read. */
  const over = shells.find((s) => s.exited && s.exitCode === 0 && !s.signIn);
  useEffect(() => {
    if (over) void close(over.terminalId);
  }, [over]);

  const { repos } = state;
  const place = useMemo(() => {
    const id = repos.find((r) => r.id === lastProject())?.id ?? repos.find((r) => r.state === 'ready')?.id;
    return id ? { repoId: id } : null;
  }, [repos, front]);
  useEffect(() => void actions.refreshRepos(), [actions]);
  const sh = useShell('terminal', { place, watch: () => showFeed(true) });
  /* What the bar and Lobstack Code ask of this window. */
  const inShell = (then: () => void) => (): void => {
    terminalState.setActive('lobstack');
    then();
  };
  useAsked('terminal', { help: inShell(() => void sh.run('help')), clear: inShell(sh.clear), find: inShell(() => document.getElementById('term-in')?.focus()), watch: () => showFeed(true) });

  const on = t.active === FEED && feed ? FEED : shells.some((s) => s.terminalId === t.active) ? t.active : 'lobstack';
  const ours = on === 'lobstack';
  /* Two of the same are told apart by a number. */
  const seen = new Map<string, number>();
  const names = shells.map((s) => {
    const n = (seen.get(s.title) ?? 0) + 1;
    seen.set(s.title, n);
    return n > 1 ? `${s.title} ${n}` : s.title;
  });
  const tab = (id: string, name: string, title: string, shut: () => void): JSX.Element => (
    <span key={id} className={p('ttab', on === id && 'on')}>
      <button type="button" aria-pressed={on === id} title={title} onClick={() => terminalState.setActive(id)}>
        <G i="term" s={14} />
        {name}
      </button>
      <button type="button" className={p('tx')} aria-label={`Close ${name}`} onClick={shut}>
        <G i="x" s={11} />
      </button>
    </span>
  );
  const another = bot ? `New shell where ${bot.name} works` : 'New shell tab';
  return (
    <div className={p('wfull term')}>
      <div className={p('ttabs')} data-drag="">
        <WindowKeys />
        <button type="button" className={p('ttab', ours && 'on')} aria-pressed={ours} onClick={() => terminalState.setActive('lobstack')}>
          <AppIcon src="/desktop/lobstack.webp" size={14} />
          Lobstack Shell
        </button>
        {feed ? tab(FEED, 'What Agents Run', 'Every command an agent runs, as it runs. Only to read', () => showFeed(false)) : null}
        {shells.map((s, i) => tab(s.terminalId, names[i]!, s.cwd, () => void close(s.terminalId)))}
        <button type="button" className={p('ttab tadd')} aria-label={another} title={problem ?? another} disabled={problem !== null} onClick={() => void openNew()}>
          <G i="plus" s={14} />
        </button>
      </div>
      <ShellPage sh={sh} on={ours} front={front} model={models ? modelOf(models, models.default).name : ''} space={state.workspaces.find((w) => w.id === state.activeWorkspaceId)?.name ?? ''} />
      <div className={p('tbody', ours && 'hidden')}>
        <div className={`${p('tout')} os-term`}>
          {feed ? <AgentCommands on={on === FEED} /> : null}
          {shells.map((s) => (
            <Shell key={s.terminalId} info={s} on={on === s.terminalId} focus={front} />
          ))}
        </div>
      </div>
    </div>
  );
}
