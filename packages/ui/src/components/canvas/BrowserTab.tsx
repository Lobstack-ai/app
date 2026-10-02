import { PaneBar, PaneBody, PaneEmpty, PaneTitle } from './Pane.js';

/** A bot's live browser in a canvas tab (B1-B3). Placeholder until its part of the canvas update lands. */
export function BrowserTab(_props: { botId: string }): JSX.Element {
  return (
    <>
      <PaneBar>
        <PaneTitle name="Browser" />
      </PaneBar>
      <PaneBody>
        <PaneEmpty title="Browser" />
      </PaneBody>
    </>
  );
}
