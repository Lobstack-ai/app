import { PaneBar, PaneBody, PaneEmpty, PaneTitle } from './Pane.js';

/** A finished run's browser steps as a filmstrip (B4). Placeholder until its part of the canvas update lands. */
export function RunFilmstrip(_props: { runId: string }): JSX.Element {
  return (
    <>
      <PaneBar>
        <PaneTitle name="Run" />
      </PaneBar>
      <PaneBody>
        <PaneEmpty title="Run" />
      </PaneBody>
    </>
  );
}
