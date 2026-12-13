import { useEffect, useState } from 'react';
import { firstAnswerLine, perfSummary, type FirstAnswerView, type PerfSnapshot } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { updateReport } from '../../components/ReportDialog.js';
import { codeSigning, isDesktopShell, runUpdate, updateChannel, waitForBridge, type UpdateChannel, type UpdateState } from '../../lib/platform.js';
import { Group, Pill, Row, SectionHead, SwitchRow } from './ui.js';

/*
 * Settings › About: which version this is, getting the next one, and
 * reporting a problem. What was "Updates" (and before that "About & Updates").
 *
 * Nothing installs without a press: an app that replaces itself while
 * somebody is halfway through approving a write is not being helpful. And a
 * build made without the release key cannot ever find an update, so it says
 * so in words rather than offering a button that quietly does nothing.
 */

export function AboutSection(): JSX.Element {
  return (
    <>
      <SectionHead title="About" />
      <VersionGroup />
      <SpeedGroup />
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

/** The notices file the UI build puts beside index.html (scripts/third-party-licenses.mjs). */
export const LICENSES_HREF = '/THIRD_PARTY_LICENSES.txt';

/**
 * "Open-source licences": the notices of everything the app ships that is not
 * ours. A browser opens the link itself, in a new tab. A desktop webview has
 * no tab to open, so the file is read from the app's own origin and handed to
 * the system's text viewer, the way an attachment's Open is (`open_artifact`).
 */
async function openLicences(): Promise<void> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') {
    globalThis.open?.(LICENSES_HREF, '_blank', 'noopener,noreferrer');
    return;
  }
  const res = await fetch(LICENSES_HREF);
  if (!res.ok || (res.headers.get('content-type') ?? '').includes('html')) throw new Error('This build has no licence file.');
  const data = new Uint8Array(await res.arrayBuffer());
  await invoke('open_artifact', { name: 'THIRD_PARTY_LICENSES.txt', data: Array.from(data) });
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
    <Group
      label="Lobstack"
      note={
        <a
          className="linkish"
          href={LICENSES_HREF}
          target="_blank"
          rel="noreferrer noopener"
          onClick={(e) => {
            if (!desktop) return;
            e.preventDefault();
            void openLicences().catch((err: unknown) =>
              actions.store.toast('error', err instanceof Error ? err.message : 'The licence file could not be opened.'),
            );
          }}
        >
          Open-source licences
        </a>
      }
    >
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

/** "On 2 Nov, 10:03" -- short, in the person's own clock. */
function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** What the switch's one line says, for each state it can be in. */
export function shareHint(view: FirstAnswerView): string {
  if (view.share.sentAt) return `Sent once, on ${when(view.share.sentAt)}. Nothing else is ever sent.`;
  if (view.backfilled) return 'Only a time measured as it happened is sent, so this one stays on this computer.';
  if (view.share.asked && !view.share.on) return 'You said no, so it stays on this computer. Turn this on to send it once.';
  return 'Sends only this number, your system and the app version to Lobstack, once. Nothing about you or your work.';
}

/**
 * Install-to-first-answer (core firstAnswer.ts): how long it took from
 * opening Lobstack for the first time to the first answer an agent finished
 * for you. Shown plainly; shared only if the switch under it is turned on,
 * which it is not until someone does.
 */
export function FirstAnswerRows({
  view,
  busy = false,
  onShare,
}: {
  view: FirstAnswerView;
  busy?: boolean;
  onShare: (on: boolean) => void;
}): JSX.Element {
  return (
    <>
      <Row
        name={firstAnswerLine(view.seconds, 'Lobstack')}
        hint={
          view.firstAnswerAt
            ? view.backfilled
              ? 'Worked out from what this computer already had.'
              : `Installed ${when(view.installedAt ?? view.firstAnswerAt)}, answered ${when(view.firstAnswerAt)}`
            : undefined
        }
      />
      {view.share.available ? (
        <SwitchRow
          name="Share it anonymously"
          hint={shareHint(view)}
          checked={view.share.on}
          busy={busy}
          disabled={busy || view.share.sentAt !== null}
          onChange={onShare}
        />
      ) : null}
    </>
  );
}

/**
 * The one choice left from "Your first answer" (app sweep, 2026-12-13): the
 * permanent "Your first answer came…" card is gone -- the question under the
 * first reply already showed it once -- but someone who answered that
 * question can still change their mind here. Only while there is something to
 * choose: a build with nowhere to send it, or a number already sent, has no row.
 */
function FirstAnswerShare(): JSX.Element | null {
  const actions = useActions();
  /* The same answer the question under the first reply records: one source, so each shows the other's. */
  const view = useAppState().firstAnswer;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void actions.refreshFirstAnswer();
  }, [actions]);
  if (!view || !view.share.available || view.share.sentAt !== null || !view.firstAnswerAt) return null;
  return (
    <SwitchRow
      name="Share how long your first answer took"
      hint={shareHint(view)}
      checked={view.share.on}
      busy={busy}
      disabled={busy}
      onChange={(on) => {
        setBusy(true);
        void actions.answerFirstAnswer(on).finally(() => setBusy(false));
      }}
    />
  );
}

/**
 * How long the app took to open this time, and the memory its background
 * service is using (core perf.ts). Two lines, in words. Measured here and
 * shown here: nothing about it is sent, so there is nothing to switch on.
 */
export function SpeedRows({ snapshot }: { snapshot: PerfSnapshot }): JSX.Element | null {
  const { startup, startupHint, memory, memoryHint } = perfSummary(snapshot);
  if (!startup && !memory) return null;
  return (
    <>
      {startup ? <Row name={startup} hint={startupHint ?? undefined} /> : null}
      {memory ? <Row name={memory} hint={memoryHint ?? undefined} /> : null}
    </>
  );
}

function SpeedGroup(): JSX.Element | null {
  const actions = useActions();
  const [snapshot, setSnapshot] = useState<PerfSnapshot | null>(null);
  useEffect(() => {
    let live = true;
    /* Quiet: a daemon that cannot say leaves the group out; it is not worth a toast. */
    void actions
      .perfSnapshot()
      .then((s) => live && setSnapshot(s));
    return () => {
      live = false;
    };
  }, [actions]);
  if (!snapshot) return null;
  const summary = perfSummary(snapshot);
  if (!summary.startup && !summary.memory) return null;
  return (
    <Group label="Speed and memory" note="Measured on this computer. It is not sent anywhere.">
      <SpeedRows snapshot={snapshot} />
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
    <Group label="Something went wrong?" note="Nothing is sent unless you say yes: a report you read first, and your first-answer time if you agree.">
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
      <FirstAnswerShare />
    </Group>
  );
}
