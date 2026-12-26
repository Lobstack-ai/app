import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { presenceFor } from '../../state/store.js';
import { useCanvas } from '../../lib/canvasState.js';
import { BotSigil } from '../../components/Sigil.js';
import { BrowserTab } from '../../components/canvas/BrowserTab.js';
import { Nothing, Pane } from '../frame.js';

/**
 * Browser: every agent's own browser, a tab each. Watch one work, or take over.
 *
 * It is not yet a browser for the person: that needs Chromium inside the app
 * (approved, not built), and a page in a frame would be a poor stand-in.
 */
export function BrowserApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const canvas = useCanvas();
  const bots = state.bots.filter((b) => !b.archived);
  const [picked, setPicked] = useState<string | null>(null);
  /* An agent that just opened a page, or asked for a hand with one, comes forward. */
  useEffect(() => {
    if (canvas.browser) setPicked(canvas.browser);
  }, [canvas.browser]);
  const at = bots.find((b) => b.id === picked) ?? bots.find((b) => presenceFor(state, b.id).activeRuns > 0) ?? bots[0];
  return (
    <Pane
      front={front}
      bare
      fill={at !== undefined}
      lead={
        <div className="os-btabs" role="tablist" aria-label="Agents’ browsers">
          {bots.map((b) => (
            <button key={b.id} type="button" role="tab" aria-selected={b.id === at?.id} className={b.id === at?.id ? 'is-on' : ''} onClick={() => setPicked(b.id)}>
              <BotSigil id={b.id} name={b.name} size={18} />
              <span>{b.name}</span>
            </button>
          ))}
        </div>
      }
    >
      {at ? (
        <BrowserTab key={at.id} botId={at.id} />
      ) : (
        <Nothing
          title="No Agent Has a Browser Yet"
          action={
            <button type="button" className="btn btn--primary" onClick={() => actions.setView({ kind: 'first_bot' })}>
              New Agent
            </button>
          }
        >
          Each agent gets its own browser. You can watch it work here, and take over any time.
        </Nothing>
      )}
    </Pane>
  );
}
