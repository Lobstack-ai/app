import { PaneBar, PaneBody, PaneEmpty, PaneTitle } from './Pane.js';

/** A routine, workflow or trigger as a recipe (A1-A4, W2). Placeholder until its part of the canvas update lands. */
export function AutomationTab(_props: { kind: 'routine' | 'trigger'; id: string }): JSX.Element {
  return (
    <>
      <PaneBar>
        <PaneTitle name="Automation" />
      </PaneBar>
      <PaneBody>
        <PaneEmpty title="Automation" />
      </PaneBody>
    </>
  );
}
