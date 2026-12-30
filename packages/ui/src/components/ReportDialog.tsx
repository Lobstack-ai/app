import { useEffect, useMemo, useRef, useState } from 'react';
import {
  REPORT_LOG_LINES,
  composeReport,
  redactForReport,
  type ReportBase,
  type ReportContext,
  type ReportPayload,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { useExitThen } from '../lib/presence.js';
import { shellDaemonInfo } from '../lib/platform.js';
import { Check, Spinner } from './Icon.js';
import uiPackage from '../../package.json';
import './report.css';

/**
 * "Send report": the review screen, and the only thing that sends.
 *
 * The app's promise is that nothing is sent unless you say yes -- no crash
 * reports, and nothing else, without an explicit
 * action. So this dialog shows the exact text that would go -- the `body` of
 * the payload, which `composeReport` builds and which carries every field the
 * payload has -- and sends only when Send is pressed. Opening it sends nothing.
 * Closing it sends nothing. A failed send is not retried or kept for later; it
 * says so and offers Copy.
 *
 * When the daemon cannot answer (it is the thing that stopped), the report is
 * built here from what the window has, cleaned with the same rules, and Send is
 * off: sending goes through the daemon, so there is nothing to send it with.
 */

export type Phase =
  | { kind: 'review' }
  | { kind: 'sending' }
  | { kind: 'sent'; id: string }
  | { kind: 'failed'; message: string };

export interface Prepared {
  base: ReportBase;
  canSend: boolean;
  /** Built in the window because the daemon did not answer. */
  local: boolean;
}

/** What the window can say about the system without the daemon. */
function browserSystem(): string {
  const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  return nav?.userAgentData?.platform || nav?.platform || 'unknown';
}

/** A report from the window alone, for when the daemon is the thing that failed. */
export function localReportBase(
  context: ReportContext,
  known: { daemonVersion: string | null; engine: string },
  daemonOutput: string | null,
): ReportBase {
  const clean = (t: string): string => redactForReport(t);
  const log = (daemonOutput ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .slice(-REPORT_LOG_LINES)
    .map(clean);
  return {
    appVersion: known.daemonVersion ?? uiPackage.version,
    os: browserSystem(),
    engine: known.engine || 'unknown',
    kind: context.kind,
    what: clean(context.what),
    message: clean(context.message),
    stack: context.stack ? clean(context.stack) : null,
    log,
    ...(log.length === 0
      ? { logNote: '(the background service is not running, so its log could not be read from here)' }
      : {}),
  };
}

/** Something typed in the reply-to box that will not be sent, because it is not an address. */
export function reportContactProblem(contact: string, payload: ReportPayload | null): boolean {
  return contact.trim() !== '' && payload?.contact === null;
}

/** Copy to the clipboard, falling back to a selection where the API is refused. */
async function copyText(text: string): Promise<boolean> {
  try {
    const clipboard = globalThis.navigator?.clipboard;
    if (!clipboard) throw new Error('no clipboard');
    await clipboard.writeText(text);
    return true;
  } catch {
    const doc = globalThis.document;
    if (!doc) return false;
    const area = doc.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    doc.body.appendChild(area);
    area.select();
    const ok = doc.execCommand?.('copy') ?? false;
    area.remove();
    return ok;
  }
}

export function ReportDialog({
  context,
  onClose,
}: {
  context: ReportContext;
  onClose: () => void;
}): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const exit = useExitThen(onClose);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [note, setNote] = useState('');
  const [contact, setContact] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'review' });
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  // Read once, when the dialog opens. The daemon gathers and cleans; nothing
  // is sent by asking.
  const known = useRef({ daemonVersion: state.daemonVersion, engine: state.engine });
  useEffect(() => {
    let live = true;
    void (async () => {
      const got = await actions.prepareReport(context);
      if (!live) return;
      if (got) {
        setPrepared({ ...got, local: false });
        return;
      }
      const info = await shellDaemonInfo();
      if (!live) return;
      setPrepared({ base: localReportBase(context, known.current, info?.lastOutput ?? null), canSend: false, local: true });
    })();
    return () => {
      live = false;
    };
  }, [actions, context]);

  useEffect(() => {
    if (prepared) noteRef.current?.focus();
  }, [prepared]);

  const payload: ReportPayload | null = useMemo(
    () => (prepared ? composeReport(prepared.base, { note, contact }) : null),
    [prepared, note, contact],
  );

  const sending = phase.kind === 'sending';
  const canSend =
    Boolean(prepared?.canSend) && !reportContactProblem(contact, payload) && !sending && phase.kind !== 'sent';

  const close = (): void => {
    if (sending) return;
    exit.close();
  };

  const send = async (): Promise<void> => {
    if (!payload || !canSend) return;
    setPhase({ kind: 'sending' });
    const result = await actions.sendReport(payload);
    setPhase(result.ok ? { kind: 'sent', id: result.id } : { kind: 'failed', message: result.message });
  };

  const copy = async (): Promise<void> => {
    if (!payload) return;
    setCopied((await copyText(payload.body)) ? 'yes' : 'no');
  };

  return (
    <ReportView
      prepared={prepared}
      payload={payload}
      note={note}
      contact={contact}
      phase={phase}
      copied={copied}
      exitState={exit.state}
      noteRef={noteRef}
      onAnimationEnd={exit.onAnimationEnd}
      onNote={setNote}
      onContact={setContact}
      onClose={close}
      onCopy={() => void copy()}
      onSend={() => void send()}
    />
  );
}

export interface ReportViewProps {
  prepared: Prepared | null;
  payload: ReportPayload | null;
  note: string;
  contact: string;
  phase: Phase;
  copied: 'yes' | 'no' | null;
  exitState?: 'open' | 'closed';
  noteRef?: React.RefObject<HTMLTextAreaElement>;
  onAnimationEnd?: (e: React.AnimationEvent) => void;
  onNote: (value: string) => void;
  onContact: (value: string) => void;
  onClose: () => void;
  onCopy: () => void;
  /** The only way out of this component to the network. Bound to Send and nothing else. */
  onSend: () => void;
}

/**
 * The dialog as drawn. No effects and no reach into the runtime, so a test can
 * render any state of it and read exactly what a person would see.
 */
export function ReportView({
  prepared,
  payload,
  note,
  contact,
  phase,
  copied,
  exitState = 'open',
  noteRef,
  onAnimationEnd,
  onNote,
  onContact,
  onClose,
  onCopy,
  onSend,
}: ReportViewProps): JSX.Element {
  const contactProblem = reportContactProblem(contact, payload);
  const sending = phase.kind === 'sending';
  const sent = phase.kind === 'sent';
  const canSend = Boolean(prepared?.canSend) && !contactProblem && !sending && !sent;
  const close = onClose;
  return (
    <div
      className="rpt"
      data-state={exitState}
      role="dialog"
      aria-modal="true"
      aria-labelledby="rpt-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button type="button" className="rpt__scrim" onClick={close} aria-label="Close" tabIndex={-1} />

      <div className="rpt__panel" onAnimationEnd={onAnimationEnd}>
        <header className="rpt__head">
          <h2 className="rpt__title" id="rpt-title">
            Send a report
          </h2>
          <p className="rpt__lede">
            Nothing leaves this computer unless you press Send. Below is everything that would be sent to
            Lobstack. Keys, tokens, email addresses and your home folder have already been taken out.
          </p>
        </header>

        <div className="rpt__body">
          {!prepared || !payload ? (
            <p className="rpt__waiting">
              <Spinner /> Gathering the details…
            </p>
          ) : (
            <>
              <label className="stack">
                <span className="label">What were you doing? (optional)</span>
                <textarea
                  ref={noteRef}
                  className="field rpt__note"
                  rows={3}
                  value={note}
                  disabled={sending || sent}
                  placeholder="For example: I asked the Billing agent for last month’s payouts."
                  onChange={(e) => onNote(e.target.value)}
                />
              </label>

              <label className="stack">
                <span className="label">Email, if you’d like a reply (optional)</span>
                <input
                  className="field"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={contact}
                  disabled={sending || sent}
                  placeholder="Leave empty to send without it"
                  onChange={(e) => onContact(e.target.value)}
                />
                {contactProblem ? (
                  <span className="hint err">That doesn’t look like an email address. Fix it or clear it.</span>
                ) : null}
              </label>

              <div className="stack">
                <span className="label" id="rpt-preview-label">
                  Exactly what will be sent
                </span>
                <pre className="rpt__text" aria-labelledby="rpt-preview-label" tabIndex={0}>
                  {payload.body}
                </pre>
              </div>
            </>
          )}
        </div>

        <footer className="rpt__foot">
          <p className="rpt__status" role="status" aria-live="polite">
            {sent ? (
              <span className="rpt__sent">
                <Check size={13} /> Sent — reference <code className="rpt__ref">{phase.id}</code>
              </span>
            ) : phase.kind === 'failed' ? (
              <span className="rpt__failed">
                Not sent. {phase.message}
                {/copy it/i.test(phase.message) ? '' : ' You can copy it instead.'}
              </span>
            ) : copied === 'yes' ? (
              'Copied. Nothing was sent.'
            ) : copied === 'no' ? (
              <span className="rpt__failed">Could not reach the clipboard. Select the text above and copy it.</span>
            ) : prepared && !prepared.canSend ? (
              prepared.local
                ? 'Sending needs the background service, which isn’t running. Copy it instead.'
                : 'This version has nowhere to send reports. Copy it instead.'
            ) : null}
          </p>
          <div className="rpt__actions">
            {sent ? (
              <button type="button" className="btn btn--primary" onClick={close}>
                Close
              </button>
            ) : (
              <>
                <button type="button" className="btn btn--quiet" onClick={close} disabled={sending}>
                  Cancel
                </button>
                <button type="button" className="btn" onClick={onCopy} disabled={!payload || sending}>
                  Copy instead
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={onSend}
                  disabled={!canSend || !payload}
                >
                  {sending ? <Spinner /> : null}
                  {sending ? 'Sending…' : 'Send'}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/** A failed update, as a report. Shared by Settings and the update banner. */
export function updateReport(state: { phase: 'checking' | 'downloading' | 'installing'; message: string }): ReportContext {
  return {
    kind: 'update',
    what:
      state.phase === 'installing'
        ? 'The update did not install'
        : state.phase === 'downloading'
          ? 'The update did not download'
          : 'Checking for updates failed',
    message: state.message,
  };
}

/**
 * "Send report" under a failed update. Its own component so the banner, which
 * renders outside the runtime in its tests, only reaches for it when it fails.
 */
export function UpdateReportLink({
  state,
}: {
  state: { phase: 'checking' | 'downloading' | 'installing'; message: string };
}): JSX.Element {
  const actions = useActions();
  return (
    <button type="button" className="linkish" onClick={() => actions.store.openReport(updateReport(state))}>
      Send report
    </button>
  );
}

/**
 * The dialog for whatever the store says is open. Mounted once, beside the
 * toasts; every "Send report" button in the app opens it with `openReport`.
 */
export function ReportHost(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (!state.report) return null;
  const c = state.report;
  // Keyed, so a second report opened over the first starts clean.
  return <ReportDialog key={`${c.kind}:${c.what}:${c.message}`} context={c} onClose={() => actions.store.closeReport()} />;
}
