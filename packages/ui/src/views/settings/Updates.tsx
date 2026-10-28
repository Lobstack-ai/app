import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { updateReport } from '../../components/ReportDialog.js';
import { codeSigning, isDesktopShell, runUpdate, updateChannel, type UpdateChannel, type UpdateState } from '../../lib/platform.js';
import { Group, Pill, Row, SectionHead } from './ui.js';

/*
 * Settings › Updates: which version this is, getting the next one, and
 * reporting a problem. What was "About & Updates".
 *
 * Nothing installs without a press: an app that replaces itself while
 * somebody is halfway through approving a write is not being helpful. And a
 * build made without the release key cannot ever find an update, so it says
 * so in words rather than offering a button that quietly does nothing.
 */

export function UpdatesSection(): JSX.Element {
  return (
    <>
      <SectionHead title="Updates" />
      <VersionGroup />
      <ReportGroup />
    </>
  );
}

/**
 * The build says it is unsigned, before the operating system does.
 *
 * SmartScreen's "Windows protected your PC" and Gatekeeper's "cannot be
 * opened" read as verdicts on the app. They are verdicts on the absence of a
 * certificate, and saying that here is the difference between a person who
 * understands the warning and one who learns to click through all of them.
 */
export function UnsignedNotice({ signing = codeSigning() }: { signing?: ReturnType<typeof codeSigning> }): JSX.Element | null {
  if (signing !== 'unsigned') return null;
  return (
    <details className="hint unsigned">
      <summary>This build is not code-signed — see why</summary>
      <p>
        Windows SmartScreen warns when you install it (More info, then Run anyway), and macOS will not open a downloaded
        copy until you right-click it and choose Open. That is what any installer without a publisher certificate gets.
      </p>
      <p>
        A certificate is issued to the publisher after the certificate authority, or Apple, has checked who they are.
        That has not been done yet, so builds are unsigned. Signing proves who published a file and that it has not been
        altered since; it says nothing about what the app does. The release pipeline starts signing the moment the
        certificates exist.
      </p>
    </details>
  );
}

/** What the version row says under its name, for each state of the updater. */
export function updateLine(state: UpdateState, configured: boolean): string {
  if (!configured) return 'This build has no update channel. Install a newer one from the downloads page.';
  switch (state.kind) {
    case 'checking':
      return 'Checking…';
    case 'current':
      return 'You are on the latest version.';
    case 'available':
      return `Version ${state.version} is available.`;
    case 'downloading':
      return 'Downloading…';
    case 'installing':
      return 'Installing…';
    case 'restart':
      return 'Installed. Close and reopen the app to finish.';
    case 'failed':
      return state.phase === 'installing'
        ? `Could not install the update: ${state.message}`
        : state.phase === 'downloading'
          ? `Could not download the update: ${state.message}`
          : `Could not check for updates: ${state.message}`;
    default:
      return 'Checks when you press the button.';
  }
}

function VersionGroup(): JSX.Element {
  const state0 = useAppState();
  const actions = useActions();
  const desktop = isDesktopShell();
  /* `null` is "still asking": "no channel" for a frame, then a working button, reads as a bug. */
  const [channel, setChannel] = useState<UpdateChannel | null>(null);
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });

  useEffect(() => {
    if (desktop) void updateChannel().then(setChannel);
  }, [desktop]);

  const version = state0.daemonVersion ?? 'unknown';
  const configured = channel === 'ready';
  const busy = state.kind === 'checking' || state.kind === 'downloading' || state.kind === 'installing';

  return (
    <Group label="Lobstack">
      <Row
        name={`Version ${version}`}
        hint={
          !desktop
            ? 'Updates are installed by the desktop app. This window is a browser.'
            : channel === null
              ? undefined
              : updateLine(state, configured)
        }
        control={
          desktop && channel !== null && channel !== 'browser' ? (
            <>
              {state.kind === 'failed' ? (
                <Pill onClick={() => actions.store.openReport(updateReport(state))}>Send report</Pill>
              ) : null}
              <Pill busy={busy} disabled={!configured || state.kind === 'restart'} onClick={() => void runUpdate(setState)}>
                Check for updates
              </Pill>
            </>
          ) : null
        }
      />
      <Row name="Workspace" hint={state0.workspace?.name ?? '—'} />
      {desktop ? (
        <div className="sx-card__msg">
          <UnsignedNotice />
        </div>
      ) : null}
    </Group>
  );
}

/**
 * Opt-in, and said as such. The button opens the review dialog; the dialog
 * shows the exact text and sends only on its own Send.
 */
function ReportGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const crash = state.previousCrash;
  return (
    <Group label="Something went wrong?" note="Lobstack sends nothing about you or your work on its own. You see a report before it goes.">
      {crash ? (
        <Row
          name="Lobstack stopped unexpectedly"
          hint={`On ${new Date(crash.at).toLocaleString()}, and started again`}
          control={
            <>
              <Pill onClick={() => actions.openCrashReport()}>Report it</Pill>
              <Pill onClick={() => void actions.dismissCrash()}>Dismiss</Pill>
            </>
          }
        />
      ) : null}
      <Row
        name="Send a report"
        hint="Nothing goes until you press Send"
        control={
          <Pill onClick={() => actions.store.openReport({ kind: 'other', what: 'A problem reported from Settings', message: '' })}>
            Send a report…
          </Pill>
        }
      />
    </Group>
  );
}
