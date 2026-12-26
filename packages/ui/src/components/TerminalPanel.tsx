import { useAsked } from '../desktop/windowAsk.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { BotShellEntry, BotShellEvent, TerminalInfo } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { BOTS_TAB, isTerminalToggle, terminalState, useTerminalState } from '../lib/terminalState.js';
import { Bot, ChevronDown, Cross, Expand, Plus, TerminalIcon } from './Icon.js';
import './terminal.css';
import { AppIcon, G, p } from '../desktop/p.js';
import { WindowKeys } from '../desktop/parts.js';

/**
 * The integrated terminal: a panel under the view, the way an editor has one.
 *
 * Tabs: "Bots" first, always there and read-only, where every command a bot
 * runs prints live as it runs; then the shells the person opened, each in the
 * working copy of the bot and conversation it was opened from (or at home).
 * The shells live in the daemon (terminal.ts), so closing the panel does not
 * end them: reopening shows the same tabs with their screens restored.
 *
 * Ctrl+` toggles it everywhere, even with the cursor in a terminal, as in VS
 * Code and Cursor. So does the button in the top bar and View → Terminal.
 */
export function TerminalPanel(): JSX.Element | null {
  const t = useTerminalState();
  if (!t.open) return null;
  return <Panel />;
}

/** LobstackOS's Terminal window: the same shells, the size of the window. */
export function TerminalWindow(): JSX.Element {
  return <Panel windowed />;
}

type Sessions = Array<TerminalInfo & { scrollback?: string }>;

function Panel({ windowed = false }: { windowed?: boolean }): JSX.Element {
  const t = useTerminalState();
  const state = useAppState();
  const actions = useActions();
  const [sessions, setSessions] = useState<Sessions>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const lastWant = useRef(t.wantNew);

  // The daemon's list is the record: a reopened panel, or a reloaded window, shows the same shells.
  useEffect(() => {
    let live = true;
    actions
      .ask('terminal.list', {})
      .then((got) => {
        if (!live || !got) return;
        if (!got.available) setProblem('This build has no terminal: its native module did not load. Reinstalling the app usually fixes it.');
        setSessions(got.terminals);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!live) return;
        setProblem(err instanceof Error ? err.message : String(err));
        setLoaded(true);
      });
    const offs = [
      actions.listen('terminal.opened', ({ terminal }) =>
        setSessions((s) => (s.some((x) => x.terminalId === terminal.terminalId) ? s : [...s, terminal])),
      ),
      actions.listen('terminal.closed', ({ terminalId }) => setSessions((s) => s.filter((x) => x.terminalId !== terminalId))),
      actions.listen('terminal.exit', ({ terminalId, exitCode }) =>
        setSessions((s) => s.map((x) => (x.terminalId === terminalId ? { ...x, exited: true, exitCode } : x))),
      ),
    ];
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, [actions]);

  // Where a new terminal opens: the bot's working copy for the conversation on screen.
  const thread = state.view.kind === 'thread' ? state.thread : null;
  const bot = thread ? state.bots.find((b) => b.id === thread.botId) : undefined;

  const openNew = useCallback(async () => {
    try {
      const info = await actions.ask('terminal.open', {
        ...(thread && bot ? { botId: bot.id, threadId: thread.id } : {}),
        cols: 100,
        rows: 24,
      });
      if (info) {
        setSessions((s) => (s.some((x) => x.terminalId === info.terminalId) ? s : [...s, info]));
        terminalState.setActive(info.terminalId);
      }
    } catch (err) {
      actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    }
  }, [actions, thread, bot]);

  // "New terminal" from the menu or the palette.
  useEffect(() => {
    if (t.wantNew !== lastWant.current && loaded && !problem) {
      lastWant.current = t.wantNew;
      void openNew();
    }
  }, [t.wantNew, loaded, problem, openNew]);

  /* The window opens on a shell, not on a list with nothing in it. */
  const started = useRef(false);
  useEffect(() => {
    if (!windowed || !loaded || problem || started.current) return;
    started.current = true;
    if (sessions.length === 0) void openNew();
    else if (t.active === BOTS_TAB) terminalState.setActive(sessions[0]!.terminalId);
  }, [windowed, loaded, problem, sessions, openNew, t.active]);

  async function closeTab(id: string): Promise<void> {
    const i = sessions.findIndex((s) => s.terminalId === id);
    await actions.ask('terminal.close', { terminalId: id }).catch(() => undefined);
    setSessions((s) => s.filter((x) => x.terminalId !== id));
    if (t.active === id) terminalState.setActive(sessions[i - 1]?.terminalId ?? sessions[i + 1]?.terminalId ?? BOTS_TAB);
  }

  // Drag the top edge to resize, as an editor's panel does.
  function startResize(e: React.PointerEvent): void {
    e.preventDefault();
    const startY = e.clientY;
    const startH = t.height;
    const move = (ev: PointerEvent): void => terminalState.setHeight(startH + (startY - ev.clientY));
    const up = (): void => {
      globalThis.removeEventListener('pointermove', move);
      globalThis.removeEventListener('pointerup', up);
    };
    globalThis.addEventListener('pointermove', move);
    globalThis.addEventListener('pointerup', up);
  }

  const newTitle = thread && bot ? `New terminal in ${bot.name}’s working copy` : 'New terminal';

  return (
    windowed ? (
      <div className={p('wfull term')}>
        <div className={p('ttabs')}>
          <WindowKeys />
          <button type="button" className={p('ttab', t.active === BOTS_TAB && 'on')} aria-pressed={t.active === BOTS_TAB} title="Every command an agent runs, live" onClick={() => terminalState.setActive(BOTS_TAB)}>
            <AppIcon src="/desktop/lobstack.webp" size={14} radius={4} />
            Agents
          </button>
          {sessions.map((s) => (
            <span key={s.terminalId} className={p('ttab', t.active === s.terminalId && 'on')}>
              <button type="button" aria-pressed={t.active === s.terminalId} title={s.cwd} onClick={() => terminalState.setActive(s.terminalId)}>
                <G i="term" s={14} />
                {s.title}
                {s.exited ? ' · ended' : ''}
              </button>
              <button type="button" className={p('tx')} aria-label={`Close ${s.title}`} onClick={() => void closeTab(s.terminalId)}>
                <G i="x" s={11} />
              </button>
            </span>
          ))}
          <button type="button" className={p('ttab tadd')} aria-label={newTitle} title={newTitle} disabled={Boolean(problem)} onClick={() => void openNew()}>
            <G i="plus" s={14} />
          </button>
        </div>
        <div className={p('tbody')}>
          <div className="os-old term__body os-term">
            {problem ? (
              <p className="term__problem">{problem}</p>
            ) : (
              <>
                <BotsFeed visible={t.active === BOTS_TAB} />
                {sessions.map((s) => (
                  <Shell key={s.terminalId} info={s} visible={t.active === s.terminalId} />
                ))}
              </>
            )}
          </div>
        </div>
      </div>
    ) : (
    <section
      className={`term${t.maximized ? ' is-max' : ''}`}
      style={t.maximized ? undefined : { height: t.height }}
      aria-label="Terminal"
    >
      <div className="term__grip" role="separator" aria-orientation="horizontal" aria-label="Resize the terminal" onPointerDown={startResize} />
      <div className="term__head">
        <div className="term__tabs" role="tablist" aria-label="Terminals">
          <button
            type="button"
            role="tab"
            aria-selected={t.active === BOTS_TAB}
            className={`term__tab${t.active === BOTS_TAB ? ' is-on' : ''}`}
            onClick={() => terminalState.setActive(BOTS_TAB)}
            title="Every command an agent runs, live"
          >
            <Bot size={13} /> Agents
          </button>
          {sessions.map((s) => (
            <div key={s.terminalId} className={`term__tab term__tab--shell${t.active === s.terminalId ? ' is-on' : ''}`}>
              <button
                type="button"
                role="tab"
                aria-selected={t.active === s.terminalId}
                className="term__tabbtn"
                onClick={() => terminalState.setActive(s.terminalId)}
                title={s.cwd}
              >
                <TerminalIcon size={13} />
                <span className="term__tabname">{s.title}</span>
                {s.exited ? <span className="term__exited">exited</span> : null}
              </button>
              <button type="button" className="term__x" aria-label={`Close ${s.title}`} title="Close terminal" onClick={() => void closeTab(s.terminalId)}>
                <Cross size={11} />
              </button>
            </div>
          ))}
        </div>
        <div className="term__tools">
          <button type="button" className="term__tool" aria-label={newTitle} title={newTitle} disabled={Boolean(problem)} onClick={() => void openNew()}>
            <Plus size={13} />
          </button>
          <button
            type="button"
            className="term__tool"
            aria-label={t.maximized ? 'Restore the terminal' : 'Maximize the terminal'}
            aria-pressed={t.maximized}
            title={t.maximized ? 'Restore' : 'Maximize'}
            onClick={() => terminalState.toggleMaximized()}
          >
            <Expand size={13} />
          </button>
          <button type="button" className="term__tool" aria-label="Hide the terminal" title="Hide (Ctrl+`)" onClick={() => terminalState.hide()}>
            <ChevronDown size={13} />
          </button>
        </div>
      </div>
      <div className="term__body">
        {problem ? (
          <p className="term__problem">{problem}</p>
        ) : (
          <>
            <BotsFeed visible={t.active === BOTS_TAB} />
            {sessions.map((s) => (
              <Shell key={s.terminalId} info={s} visible={t.active === s.terminalId} />
            ))}
          </>
        )}
      </div>
    </section>
    )
  );
}

/* ------------------------------------------------------------------ */
/* xterm, themed from the app's own tokens                             */
/* ------------------------------------------------------------------ */

function token(name: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch {
    return '';
  }
}

/** Background and text from the theme in force; xterm's own ANSI palette for program output. */
function themeNow(): ITheme {
  const bg = token('--surface-sunken');
  const fg = token('--text');
  const sel = token('--surface-active');
  return {
    ...(bg ? { background: bg, cursorAccent: bg } : {}),
    ...(fg ? { foreground: fg, cursor: fg } : {}),
    ...(sel ? { selectionBackground: sel } : {}),
  };
}

function useXterm(opts: { readOnly?: boolean }): {
  host: React.RefObject<HTMLDivElement>;
  term: React.MutableRefObject<Terminal | null>;
  fit: React.MutableRefObject<FitAddon | null>;
} {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  useEffect(() => {
    if (!host.current) return undefined;
    const x = new Terminal({
      fontFamily: token('--font-mono') || 'monospace',
      fontSize: 12.5,
      lineHeight: 1.25,
      cursorBlink: !opts.readOnly,
      disableStdin: Boolean(opts.readOnly),
      scrollback: 5000,
      theme: themeNow(),
      allowProposedApi: false,
    });
    const f = new FitAddon();
    x.loadAddon(f);
    // Ctrl+` belongs to the app (toggle the panel), not to the shell.
    x.attachCustomKeyEventHandler((e) => !isTerminalToggle(e));
    x.open(host.current);
    term.current = x;
    fit.current = f;
    // Follow the app's theme as it changes.
    const watch = new MutationObserver(() => {
      x.options.theme = themeNow();
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    const onScheme = (): void => {
      x.options.theme = themeNow();
    };
    mq?.addEventListener?.('change', onScheme);
    return () => {
      watch.disconnect();
      mq?.removeEventListener?.('change', onScheme);
      x.dispose();
      term.current = null;
      fit.current = null;
    };
  }, [opts.readOnly]);
  return { host, term, fit };
}

/** Fit to the panel whenever it is shown or resized; tell the daemon the new size. */
function useFit(
  visible: boolean,
  host: React.RefObject<HTMLDivElement>,
  term: React.MutableRefObject<Terminal | null>,
  fit: React.MutableRefObject<FitAddon | null>,
  onSize?: (cols: number, rows: number) => void,
): void {
  useEffect(() => {
    if (!visible || !host.current) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const doFit = (): void => {
      try {
        fit.current?.fit();
      } catch {
        return;
      }
      const x = term.current;
      if (x && onSize) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => onSize(x.cols, x.rows), 80);
      }
    };
    doFit();
    term.current?.focus();
    const ro = new ResizeObserver(doFit);
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [visible, host, term, fit, onSize]);
}

export function Shell({ info, visible }: { info: TerminalInfo & { scrollback?: string }; visible: boolean }): JSX.Element {
  const actions = useActions();
  const { host, term, fit } = useXterm({});
  const id = info.terminalId;
  const initial = useRef(info.scrollback ?? '');

  useEffect(() => {
    const x = term.current;
    if (!x) return undefined;
    if (initial.current) x.write(initial.current);
    const sub = x.onData((data) => {
      void actions.ask('terminal.input', { terminalId: id, data }).catch(() => undefined);
    });
    const off = actions.listen('terminal.data', (e) => {
      if (e.terminalId === id) x.write(e.data);
    });
    const offExit = actions.listen('terminal.exit', (e) => {
      if (e.terminalId === id) x.write(`\r\n\x1b[2m[The shell ended with code ${e.exitCode}. Close this tab or open a new one.]\x1b[0m\r\n`);
    });
    return () => {
      sub.dispose();
      off();
      offExit();
    };
  }, [actions, id, term]);

  const onSize = useCallback(
    (cols: number, rows: number) => void actions.ask('terminal.resize', { terminalId: id, cols, rows }).catch(() => undefined),
    [actions, id],
  );
  useFit(visible, host, term, fit, onSize);
  useAsked('terminal', visible ? { clear: () => term.current?.clear(), help: () => void actions.ask('terminal.input', { terminalId: id, data: 'help\r' }).catch(() => undefined) } : {});

  return <div ref={host} className="term__xterm" hidden={!visible} data-terminal={id} />;
}

/** "Bots": every command a bot runs, as it runs, read-only. */
function BotsFeed({ visible }: { visible: boolean }): JSX.Element {
  const actions = useActions();
  const { host, term, fit } = useXterm({ readOnly: true });

  useEffect(() => {
    const x = term.current;
    if (!x) return undefined;
    const names = new Map<string, string>();
    let current: string | null = null;
    const dim = (s: string): string => `\x1b[2m${s}\x1b[0m`;
    const crlf = (s: string): string => s.replace(/\r?\n/g, '\r\n');
    const header = (e: BotShellEntry): void => {
      names.set(e.id, e.botName);
      x.write(`\r\n${dim(`── ${e.botName} · ${shortPath(e.cwd)} ──`)}\r\n\x1b[1m$ ${e.command}\x1b[0m\r\n`);
      current = e.id;
    };
    const ending = (exitCode: number | null, timedOut: boolean): void => {
      x.write(dim(`[${timedOut ? 'stopped: took too long' : `exit ${exitCode ?? '?'}`}]`) + '\r\n');
    };
    let empty = true;
    // Read-only: no cursor to suggest it takes typing.
    x.write('\x1b[?25l');
    void actions
      .ask('terminal.botHistory', {})
      .then((entries) => {
        if (!entries) return;
        for (const e of entries) {
          header(e);
          if (e.output) x.write(crlf(e.output));
          if (e.done) ending(e.exitCode, e.timedOut);
          empty = false;
        }
        if (empty) x.write(dim('Commands your agents run show here, live, as they run.') + '\r\n');
      })
      .catch(() => undefined);
    const off = actions.listen('terminal.bot', (ev: BotShellEvent) => {
      if (ev.kind === 'start') return header(ev.entry);
      if (ev.id !== current) {
        x.write(`\r\n${dim(`── ${names.get(ev.id) ?? 'An agent'}, continued ──`)}\r\n`);
        current = ev.id;
      }
      if (ev.kind === 'data') x.write(crlf(ev.chunk));
      else ending(ev.exitCode, ev.timedOut);
    });
    return off;
  }, [actions, term]);

  useFit(visible, host, term, fit);
  return <div ref={host} className="term__xterm" hidden={!visible} data-terminal="bots" />;
}

function shortPath(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : p;
}
