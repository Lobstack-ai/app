import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { astacProgram, botRuntime, outsideAgentId, type Bot } from '@harness/core';
import { useActions, useAppState, type Actions } from '../state/app.js';
import { workChoices, workMark, workName, workspaceRuntime, type WorkChoice } from '../lib/runtimes.js';
import { usePresence } from '../lib/presence.js';
import { RuntimeMark } from './RuntimeList.js';
import { BotSigil } from './Sigil.js';
import { Check, ChevronDown } from './Icon.js';
import { focusFirstItem, onMenuKeyDown } from './Menu.js';
import './work.css';

/*
 * "Who does the work" (approved design, 2026-12-15): the runtime one agent
 * runs on, chosen beside Send. Lobstack picks a model for each job and bills
 * through Lobstack; Claude, Codex, Copilot and Hermes run on the person's own
 * plan. Choosing one sets the agent's own runtime -- the same setting as its
 * About tab (Drawer.tsx `runtime`) -- so it holds for every conversation with
 * that agent. One that is not installed or signed in yet is set and its setup
 * opens in Settings › Runtime, the same steps as there (RuntimeList.tsx).
 */

/** The workspace's own runtime, as every surface here names it. */
export function useOwnRuntime(): ReturnType<typeof workspaceRuntime> {
  const state = useAppState();
  return workspaceRuntime(state.engine, state.provider);
}

/** An agent's Lob with the mark of what it runs on at its bottom-right. */
export function AgentOnRuntime({
  bot,
  botId,
  runtime,
  size = 36,
}: {
  bot: Bot | undefined;
  botId: string;
  /** What it ran on; defaults to the agent's runtime as set now. */
  runtime?: string | null;
  size?: number;
}): JSX.Element {
  const state = useAppState();
  const own = useOwnRuntime();
  const on = runtime === undefined ? (bot ? botRuntime(bot) : null) : runtime;
  const badge = Math.round(size / 2);
  return (
    <span className="agent-on" style={{ width: size, height: size }}>
      <BotSigil id={botId} name={bot?.name} avatar={bot?.avatar} size={size} />
      <span className="agent-on__badge" aria-hidden="true">
        <RuntimeMark mark={workMark(on, state.models, own)} size={badge} />
      </span>
    </span>
  );
}

/** The chip beside Send, and its menu. */
export function WorkChip({ bot }: { bot: Bot }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const current = botRuntime(bot);
  const choices = useMemo(() => workChoices(state.models, own, current), [state.models, own, current]);
  const name = workName(current, state.models, own);
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const ticked = box.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    if (ticked) ticked.focus();
    else focusFirstItem(box.current);
  }, [open]);

  const close = (reason: 'escape' | 'tab'): void => {
    setOpen(false);
    if (reason === 'escape') button.current?.focus();
  };

  const choose = (c: WorkChoice): void => {
    setOpen(false);
    button.current?.focus();
    void chooseWork(actions, bot, c);
  };

  /* An agent written in Astac is its program: there is nobody else to give the work to. */
  if (astacProgram(current)) return <></>;

  return (
    <div className="work" ref={box}>
      <button
        type="button"
        ref={button}
        className={`work__chip${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={`Who does the work: ${name}`}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <RuntimeMark mark={workMark(current, state.models, own)} size={18} />
        <span className="work__name">{name}</span>
        <ChevronDown size={12} />
      </button>
      {presence.mounted ? (
        <div
          className="work__menu"
          id={id}
          role="menu"
          aria-label="Who does the work"
          data-state={presence.state}
          onAnimationEnd={presence.onAnimationEnd}
          onKeyDown={(e) => onMenuKeyDown(e, close)}
        >
          <WorkMenuItems
            choices={choices}
            current={current}
            onChoose={choose}
            onMore={() => {
              setOpen(false);
              actions.store.openSettings('runtime');
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Choosing a runtime for an agent: set its own runtime (unless it is already
 * that one), and for an agent program that is not installed or signed in,
 * open its setup in Settings › Runtime -- the same steps as there.
 */
export async function chooseWork(actions: Actions, bot: Bot, c: WorkChoice): Promise<void> {
  if (c.needsSetup && c.runtime) actions.store.openRuntimeSetup(outsideAgentId(c.runtime) ?? c.runtime);
  if (c.runtime !== botRuntime(bot)) await actions.updateBot(bot.id, { runtime: c.runtime });
}

/** The menu's contents: its title, one row per runtime with the current one ticked, and the way to set up more. */
export function WorkMenuItems({
  choices,
  current,
  onChoose,
  onMore,
}: {
  choices: readonly WorkChoice[];
  current: string | null;
  onChoose: (c: WorkChoice) => void;
  onMore: () => void;
}): JSX.Element {
  return (
    <>
      <p className="work__title">Who does the work</p>
      <p className="work__sub">Every one asks before changing anything and leaves a receipt.</p>
      {choices.map((c) => {
        const on = c.runtime === current;
        return (
          <button
            key={c.runtime ?? 'own'}
            type="button"
            role="menuitemradio"
            aria-checked={on}
            className={`work__row${on ? ' is-on' : ''}`}
            onClick={() => onChoose(c)}
          >
            <RuntimeMark mark={c.mark} size={32} />
            <span className="work__text">
              <span className="work__row-name">{c.name}</span>
              <span className="work__line">{c.line}</span>
            </span>
            {on ? (
              <span className="work__tick" aria-hidden="true">
                <Check size={14} />
              </span>
            ) : null}
          </button>
        );
      })}
      <button type="button" role="menuitem" className="work__more" onClick={onMore}>
        Set up more in Settings → Runtime
      </button>
    </>
  );
}
