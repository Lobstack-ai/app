import { useEffect } from 'react';
import { botRuntime, type Bot } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { RuntimeMark } from '../../components/RuntimeList.js';
import { Check } from '../../components/Icon.js';
import { workChoices, workspaceRuntime, type WorkChoice } from '../../lib/runtimes.js';

/**
 * "Who does the work" as a sheet from the bottom of the phone (the updated
 * phone design, 2026-12-15): the same choices, in the same words, as the
 * desktop's menu beside Send (components/WhoDoesTheWork.tsx, lib/runtimes.ts
 * `workChoices`). Choosing one sets the agent's own runtime, the same setting
 * as on the computer, so it holds for every conversation with that agent.
 *
 * An agent program that is not installed or signed in is set up on the
 * computer, where it runs: choosing one here says so and changes nothing.
 */
export function WhoSheet({ bot, onClose }: { bot: Bot; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = workspaceRuntime(state.engine, state.provider);
  const current = botRuntime(bot);
  const choices = workChoices(state.models, own, current);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, [onClose]);

  const choose = (c: WorkChoice): void => {
    if (c.needsSetup) {
      actions.store.toast('info', `Set up ${c.name} on your computer first, in Settings › Runtime. Then choose it here.`);
      return;
    }
    if (c.runtime !== current) void actions.updateBot(bot.id, { runtime: c.runtime });
    onClose();
  };

  return (
    <div className="ph-sheet" data-state="open">
      <button type="button" className="ph-sheet__scrim" aria-label="Close" onClick={onClose} />
      <section className="ph-sheet__panel" role="menu" aria-label="Who does the work">
        <span className="ph-sheet__grip" aria-hidden="true" />
        <p className="ph-sheet__title">Who does the work</p>
        <p className="ph-sheet__sub">Every one asks before changing anything and leaves a receipt.</p>
        {choices.map((c) => {
          const on = c.runtime === current;
          const [what, plan] = splitLine(c.line);
          return (
            <button
              key={c.runtime ?? 'own'}
              type="button"
              role="menuitemradio"
              aria-checked={on}
              className={`ph-who${on ? ' is-on' : ''}`}
              onClick={() => choose(c)}
            >
              <RuntimeMark mark={c.mark} size={40} />
              <span className="ph-who__text">
                <span className="ph-who__name">{c.name}</span>
                <span className="ph-who__line">{what}</span>
                {plan ? <span className="ph-who__plan">{plan}</span> : null}
              </span>
              {on ? (
                <span className="ph-who__tick" aria-hidden="true">
                  <Check size={18} />
                </span>
              ) : null}
            </button>
          );
        })}
        <p className="ph-sheet__more">Set up more on your computer, in Settings › Runtime.</p>
      </section>
    </div>
  );
}

/** "Anthropic’s coding agent · Runs on your Claude plan" as its two lines: what it is, and whose plan pays. */
export function splitLine(line: string): [string, string | null] {
  const at = line.indexOf(' · ');
  return at < 0 ? [line, null] : [line.slice(0, at), line.slice(at + 3)];
}
