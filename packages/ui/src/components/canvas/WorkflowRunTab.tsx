import { PaneBar, PaneBody, PaneEmpty, PaneTitle } from './Pane.js';

/** A workflow run, each step lit as it goes (W4). Placeholder until its part of the canvas update lands. */
export function WorkflowRunTab(_props: { workflowRunId: string }): JSX.Element {
  return (
    <>
      <PaneBar>
        <PaneTitle name="Workflow run" />
      </PaneBar>
      <PaneBody>
        <PaneEmpty title="Workflow run" />
      </PaneBody>
    </>
  );
}
