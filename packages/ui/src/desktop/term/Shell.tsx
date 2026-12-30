import { useCallback, useEffect, useRef } from 'react';
import { Terminal, type ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import '../code/code.css';
import type { BotShellEntry, BotShellEvent, TerminalInfo } from '@harness/core';
import { useActions } from '../../state/app.js';
import { isTerminalToggle } from '../../lib/terminalState.js';

/**
 * A real shell, drawn where the design draws one: its letters, its colors and
 * its background are read from the page around it, so it is dark in Terminal
 * and follows the look of Lobstack Code there. The shell itself lives in the
 * service: closing the window doesn't end it.
 */

const solid = (c: string): boolean => c !== '' && c !== 'transparent' && !/,\s*0\)$|\/\s*0\)$/.test(c);
function themeAt(el: HTMLElement): ITheme {
  let at: HTMLElement | null = el;
  while (at && !solid(getComputedStyle(at).backgroundColor)) at = at.parentElement;
  const background = at ? getComputedStyle(at).backgroundColor : 'black';
  const foreground = getComputedStyle(el).color;
  return { background, foreground, cursor: foreground, cursorAccent: background, selectionBackground: 'rgba(120, 150, 255, 0.35)' };
}

function useXterm(readOnly: boolean): { host: React.RefObject<HTMLDivElement>; term: React.MutableRefObject<Terminal | null>; fit: React.MutableRefObject<FitAddon | null> } {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return undefined;
    const css = getComputedStyle(el);
    const size = Number.parseFloat(css.fontSize) || 13;
    const x = new Terminal({
      fontFamily: css.fontFamily,
      fontSize: size,
      lineHeight: Math.max(1, (Number.parseFloat(css.lineHeight) || size * 1.5) / (size * 1.32)),
      cursorBlink: !readOnly,
      disableStdin: readOnly,
      scrollback: 5000,
      theme: themeAt(el),
      allowProposedApi: false,
    });
    const f = new FitAddon();
    x.loadAddon(f);
    // Ctrl ` belongs to the window, not to the shell.
    x.attachCustomKeyEventHandler((e) => !isTerminalToggle(e));
    x.open(el);
    term.current = x;
    fit.current = f;
    const again = (): void => void (x.options.theme = themeAt(el));
    const watch = new MutationObserver(() => requestAnimationFrame(again));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    const look = el.closest('.p-ide');
    if (look) watch.observe(look, { attributes: true, attributeFilter: ['class'] });
    return () => {
      watch.disconnect();
      x.dispose();
      term.current = null;
      fit.current = null;
    };
  }, [readOnly]);
  return { host, term, fit };
}

function useFit(on: boolean, { host, term, fit }: ReturnType<typeof useXterm>, onSize?: (cols: number, rows: number) => void): void {
  useEffect(() => {
    if (!on || !host.current) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const size = (): void => {
      if (!host.current?.offsetWidth) return;
      try {
        fit.current?.fit();
      } catch {
        return;
      }
      const x = term.current;
      if (!x || !onSize) return;
      clearTimeout(timer);
      timer = setTimeout(() => onSize(x.cols, x.rows), 80);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      clearTimeout(timer);
    };
  }, [on, host, term, fit, onSize]);
}

/** Nothing can be typed to a program that has ended, so there is no cursor. */
const HIDE = '\x1b[?25l';

export function Shell({ info, on, focus = true, said, ended }: { info: TerminalInfo & { scrollback?: string }; /** What a program has printed so far, asked for as it is drawn. */ said?: () => string; ended?: () => boolean; on: boolean; /** Take the keyboard when it shows. */ focus?: boolean }): JSX.Element {
  const actions = useActions();
  const it = useXterm(false);
  const { host, term } = it;
  const id = info.terminalId;
  const first = useRef(info.scrollback ?? '');
  useEffect(() => {
    const x = term.current;
    if (!x) return undefined;
    const had = said ? said() : first.current;
    if (had) x.write(had);
    if (info.run && ended?.()) x.write(HIDE);
    const sub = x.onData((data) => void actions.ask('terminal.input', { terminalId: id, data }).catch(() => undefined));
    const offs = [
      actions.listen('terminal.data', (e) => e.terminalId === id && x.write(e.data)),
      actions.listen('terminal.exit', (e) => e.terminalId === id && x.write(info.run ? HIDE : `\r\n\x1b[2m[This shell ended with code ${e.exitCode}. Close this tab or open a new one]\x1b[0m\r\n`)),
    ];
    return () => {
      sub.dispose();
      offs.forEach((off) => off());
    };
  }, [actions, id, term]);
  const onSize = useCallback((cols: number, rows: number) => void actions.ask('terminal.resize', { terminalId: id, cols, rows }).catch(() => undefined), [actions, id]);
  useFit(on, it, onSize);
  useEffect(() => {
    if (on && focus) term.current?.focus();
  }, [on, focus, term]);
  return <div ref={host} className="os-xterm" hidden={!on} data-terminal={id} />;
}

/** Every command an agent runs, as it runs. Only to read. */
export function AgentCommands({ on }: { on: boolean }): JSX.Element {
  const actions = useActions();
  const it = useXterm(true);
  const { host, term } = it;
  useEffect(() => {
    const x = term.current;
    if (!x) return undefined;
    const names = new Map<string, string>();
    let current: string | null = null;
    const dim = (s: string): string => `\x1b[2m${s}\x1b[0m`;
    const crlf = (s: string): string => s.replace(/\r?\n/g, '\r\n');
    const head = (e: BotShellEntry): void => {
      names.set(e.id, e.botName);
      const parts = e.cwd.split(/[\\/]/).filter(Boolean);
      x.write(`\r\n${dim(`${e.botName} · ${parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : e.cwd}`)}\r\n\x1b[1m$ ${crlf(e.command)}\x1b[0m\r\n`);
      current = e.id;
    };
    const end = (code: number | null, late: boolean): void => x.write(`${dim(`[${late ? 'stopped: took too long' : `exit ${code ?? '?'}`}]`)}\r\n`);
    x.write('\x1b[?25l');
    void actions.ask('terminal.botHistory', {}).then(
      (all) => {
        for (const e of all ?? []) {
          head(e);
          if (e.output) x.write(crlf(e.output));
          if (e.done) end(e.exitCode, e.timedOut);
        }
        if (!all?.length) x.write(`${dim('Commands your agents run show here, live, as they run')}\r\n`);
      },
      () => undefined,
    );
    return actions.listen('terminal.bot', (ev: BotShellEvent) => {
      if (ev.kind === 'start') return head(ev.entry);
      if (ev.id !== current) {
        x.write(`\r\n${dim(`${names.get(ev.id) ?? 'An agent'}, still going`)}\r\n`);
        current = ev.id;
      }
      if (ev.kind === 'data') x.write(crlf(ev.chunk));
      else end(ev.exitCode, ev.timedOut);
    });
  }, [actions, term]);
  useFit(on, it);
  return <div ref={host} className="os-xterm" hidden={!on} data-terminal="agents" />;
}
