import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { presenceFor } from '../../state/store.js';
import { useCanvas } from '../../lib/canvasState.js';
import { BotSigil } from '../../components/Sigil.js';
import { BrowserTab } from '../../components/canvas/BrowserTab.js';
import { p } from '../p.js';
import { Btn, Nothing, Older, WindowKeys } from '../parts.js';

/**
 * Browser: every agent's own browser, a tab each. Watch one work, or take over.
 *
 * It is not yet a browser for the person: that needs Chromium inside the app
 * (approved, not built), and a page in a frame would be a poor stand-in.
 */
export function BrowserApp(_: { front: boolean }): JSX.Element {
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
    <div className={p('wfull')} style={{ position: 'relative' }}>
      <div className={p('btabs')}>
        <WindowKeys />
        <span className={p('row')} style={{ gap: 2, minWidth: 0, flex: 1, alignSelf: 'flex-end' }} role="tablist" aria-label="Agents’ browsers">
          {bots.map((b) => (
            <button key={b.id} type="button" role="tab" aria-selected={b.id === at?.id} className={p('btab', b.id === at?.id && 'on')} onClick={() => setPicked(b.id)}>
              <BotSigil id={b.id} name={b.name} size={16} />
              <span className={p('clip grow')}>{b.name}</span>
            </button>
          ))}
        </span>
      </div>
      {at ? (
        <Older className="os-browser">
          <BrowserTab key={at.id} botId={at.id} />
        </Older>
      ) : (
        <Nothing
          i="globe"
          title="No Agent Has a Browser Yet"
          action={
            <Btn kind="white" onClick={() => actions.setView({ kind: 'first_bot' })}>
              New Agent
            </Btn>
          }
        >
          Each agent gets its own browser. You can watch it work here, and take over any time
        </Nothing>
      )}
    </div>
  );
}
