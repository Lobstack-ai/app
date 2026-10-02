import type { Id } from '@harness/core';
import { useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { canvasState } from '../lib/canvasState.js';
import { BrowserTab } from './canvas/BrowserTab.js';
import { Cross } from './Icon.js';

/*
 * A bot's browser on its own, in the canvas slot: the frame the canvas used
 * before it had tabs. Everything inside is BrowserTab, the canvas tab's body;
 * this only adds the pane round it and a way to close it. Once the canvas
 * shell draws its tabs (Canvas.tsx), it renders BrowserTab directly and this
 * has no callers left.
 */
export function LiveBrowser({ botId, width, sheet }: { botId: Id; width: number; sheet: boolean }): JSX.Element {
  const state = useAppState();
  const name = botById(state, botId)?.name ?? 'The bot';
  return (
    <>
      {sheet ? <button type="button" className="canvas__scrim" aria-label="Close the browser" onClick={() => canvasState.close()} /> : null}
      <aside className={`canvas${sheet ? ' canvas--sheet' : ''}`} style={sheet ? undefined : { width }} aria-label={`${name}’s browser`}>
        <button type="button" className="canvas__icon lbr__close" aria-label="Close" onClick={() => canvasState.close()}>
          <Cross size={15} />
        </button>
        <BrowserTab botId={botId} />
      </aside>
    </>
  );
}
