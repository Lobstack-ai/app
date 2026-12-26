import { useState } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { appNotifier, useNotifyPrefs, writePrefs } from '../../../lib/notify.js';
import { isDesktopShell } from '../../../lib/platform.js';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';
import { briefPrefs } from '../../prefs.js';
import { agentAsks, setTellPrefs, tell, useTellPrefs, type TellPrefs } from '../../tell.js';
import { Tog } from './rows.js';

/** System › Notifications. Nothing covers a window unless the person picks the card. */

const WAYS: ReadonlyArray<readonly [TellPrefs['ask'], string, string]> = [
  ['bar', 'In the top bar', 'Its question opens next to Approvals. Nothing covers your windows'],
  ['card', 'As a card', 'A card in the top right corner, over your windows'],
];

export function SetRow({ name, note, on, onChange }: { name: string; note?: string; on: boolean; onChange: (on: boolean) => void }): JSX.Element {
  return (
    <div className={p('sc-row static')}>
      <span className={p('two grow')}>
        <span>{name}</span>
        {note ? <small className={p('muted')}>{note}</small> : null}
      </span>
      <Tog on={on} label={name} onChange={onChange} />
    </div>
  );
}

export function Notifications(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const tells = useTellPrefs();
  const prefs = useNotifyPrefs();
  const brief = briefPrefs.use();
  const [refused, setRefused] = useState(false);
  const shell = isDesktopShell();
  const notify = (on: boolean): void => {
    setRefused(false);
    const notifier = on ? appNotifier() : null;
    if (!notifier) writePrefs({ on });
    else void notifier.enable().then((yes) => setRefused(shell && !yes));
  };
  const showAsk = (): void => {
    const bot = state.bots.find((b) => !b.archived);
    agentAsks({ key: `try${Date.now()}`, botId: bot?.id ?? '', who: bot?.name ?? 'Ledger', text: 'Wants to show you how it asks. This is only a try', open: () => undefined, over: () => false });
  };
  return (
    <>
      <div className={p('s-h3')}>When an Agent Needs You</div>
      <div className={p('sc-list')}>
        {WAYS.map(([id, name, note]) => (
          <button key={id} type="button" className={p('sc-row')} role="radio" aria-checked={tells.ask === id} onClick={() => setTellPrefs({ ask: id })}>
            <i className={p('tl-ra', tells.ask === id && 'on')} />
            <span className={p('two grow')}>
              <span>{name}</span>
              <small className={p('muted')}>{note}</small>
            </span>
          </button>
        ))}
        <SetRow name="Wait until I stop typing" note="Approvals still count up in the top bar" on={tells.quiet} onChange={(quiet) => setTellPrefs({ quiet })} />
        <SetRow name="Wait while a window fills the screen" note="Good for calls and videos" on={tells.full} onChange={(full) => setTellPrefs({ full })} />
      </div>
      <div className={p('s-h3')}>Small Messages</div>
      <div className={p('sc-list')}>
        <SetRow name="Show them in the top bar" note="Like “Moved to Trash”, with Undo. Anything you can already see isn’t announced" on={tells.small} onChange={(small) => setTellPrefs({ small })} />
        <div className={p('sc-row static')}>
          <span className={p('grow')}>See how it looks</span>
          <Btn onClick={showAsk}>An Agent Asks</Btn>
          <Btn onClick={() => tell('Fence quotes.pdf moved to Trash', { act: 'Undo', run: () => tell('It’s back in Downloads') })}>A Small Message</Btn>
        </div>
      </div>
      <div className={p('s-h3')}>The Brief</div>
      <div className={p('sc-list')}>
        <SetRow name="Show it when I come back" note="One card on Home: what agents did while you were away, and where to start. It never pops up" on={brief.on} onChange={(on) => briefPrefs.set({ on })} />
      </div>
      <div className={p('s-h3')}>When You’re in Another App</div>
      <div className={p('sc-list')}>
        <SetRow name="Notify me" note={refused ? 'Your computer said no. Turn them on for LobstackOS in its notification settings' : 'When an agent needs you, or has finished. Off is Do Not Disturb'} on={prefs.on} onChange={notify} />
        <SetRow name="Count on the app icon" note="How many things are waiting for you" on={prefs.badge} onChange={(badge) => writePrefs({ badge })} />
        <button type="button" className={p('sc-row')} onClick={() => actions.setView({ kind: 'agents' })}>
          <span className={p('two grow')}>
            <span>Each agent</span>
            <small className={p('muted')}>Turn one off on its own page</small>
          </span>
        </button>
      </div>
    </>
  );
}
