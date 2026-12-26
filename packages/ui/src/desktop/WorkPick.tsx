import { useMemo, useState } from 'react';
import { botRuntime, type Bot } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { workChoices, workMark, workName } from '../lib/runtimes.js';
import { RuntimeMark } from '../components/RuntimeList.js';
import { chooseWork, useOwnRuntime } from '../components/WhoDoesTheWork.js';
import { G, p } from './p.js';
import { Pop } from './parts.js';

/** What an agent thinks with, and changing it. */
export function WorkPick({ bot }: { bot: Bot }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const current = botRuntime(bot);
  const choices = useMemo(() => workChoices(state.models, own, current), [state.models, own, current]);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className={p('mp-btn')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={`${bot.name} thinks with ${workName(current, state.models, own)}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: r.left, y: r.bottom + 6 });
        }}
      >
        <RuntimeMark mark={workMark(current, state.models, own)} size={20} />
        <span className={p('clip')}>{workName(current, state.models, own)}</span>
        <G i="chevd2" s={12} />
      </button>
      {at ? (
        <Pop
          at={at}
          onClose={() => setAt(null)}
          rows={[
            ...choices.map((c) => ({ label: c.name, on: c.runtime === current, note: c.needsSetup ? 'Set up' : undefined, run: () => void chooseWork(actions, bot, c) })),
            null,
            { label: 'Models and Plans…', run: () => actions.store.openSettings('runtime') },
          ]}
        />
      ) : null}
    </>
  );
}
