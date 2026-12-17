import { useState } from 'react';
import type { ReportContext } from '@harness/core';
import { bootDetails, windowSystem } from '../lib/bootDetails.js';
import { copyText } from '../lib/clipboard.js';
import { restartDaemon, shellDaemonInfo } from '../lib/platform.js';
import { useInShell } from './DaemonWhy.js';
import { LobMascot } from './avatars.js';
import uiPackage from '../../package.json';

/*
 * A start that failed, as something a person can act on (approved design,
 * 2026-12-15): what happened in one line, that nothing is lost, and the way
 * out -- Restart Lobstack, which really restarts the background service
 * (the shell's `restart_daemon`), then reloads the window for its new token.
 * Copy details is the cleaned text to paste anywhere; "Still stuck? Send a
 * report" opens the report dialog, whose Send is the only thing that sends.
 *
 * Two cases. `unreachable`: nothing answered. `workspace`: the service is
 * running and said it could not open the workspace (`message` is what it
 * said). Outside the desktop app there is nothing to restart, so the button
 * reconnects instead.
 */

export type BootFailureKind = 'unreachable' | 'workspace';

export const BOOT_FAILURE_COPY: Record<BootFailureKind, { title: string; lead: string; what: string }> = {
  unreachable: {
    title: 'Lobstack couldn’t start',
    lead: 'Your agents and conversations are safe. Restarting usually fixes this.',
    what: 'The window could not reach the background service.',
  },
  workspace: {
    title: 'Lobstack couldn’t open your workspace',
    lead: 'Nothing has been deleted. Restart Lobstack to try again, and if it happens again, send a report.',
    what: 'The background service is running, but it could not open the workspace.',
  },
};

export function BootFailure({
  kind,
  message = null,
  url,
  onRetry,
  onReport,
}: {
  kind: BootFailureKind;
  /** What the service said, for `workspace`. */
  message?: string | null;
  url: string;
  /** Reconnect without restarting (a browser tab, which has nothing to restart). */
  onRetry: () => void;
  onReport: (context: ReportContext) => void;
}): JSX.Element {
  const copy = BOOT_FAILURE_COPY[kind];
  const inShell = useInShell();
  const [restarting, setRestarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const what = message ? `${copy.what} It said: ${message}` : copy.what;

  const restart = async (): Promise<void> => {
    if (!inShell) {
      onRetry();
      return;
    }
    setRestarting(true);
    setProblem(null);
    const r = await restartDaemon();
    if (r.ok) {
      globalThis.location?.reload();
      return;
    }
    setRestarting(false);
    setProblem(r.message);
  };

  const copyDetails = async (): Promise<void> => {
    const info = await shellDaemonInfo();
    const text = bootDetails({
      title: copy.title,
      what,
      url,
      output: info?.lastOutput ?? null,
      logDir: info?.logDir ?? null,
      version: uiPackage.version,
      system: windowSystem(),
    });
    setCopied(await copyText(text));
  };

  return (
    <div className="boot boot--failed">
      <LobMascot size={64} expression="idle" label="" className="boot__resting" />
      <div className="boot__words">
        <h1 className="boot__title">{copy.title}</h1>
        <p className="boot__lead">{copy.lead}</p>
        {/* What the service said, when it said something: a version mismatch names its own way out. */}
        {message ? <p className="boot__detail boot__said">{message}</p> : null}
      </div>
      <div className="boot__actions">
        <button type="button" className="btn btn--primary btn--tall" disabled={restarting} onClick={() => void restart()}>
          {restarting ? 'Restarting…' : inShell ? 'Restart Lobstack' : 'Try again'}
        </button>
        <button type="button" className="btn btn--tall" onClick={() => void copyDetails()}>
          {copied ? 'Copied' : 'Copy details'}
        </button>
      </div>
      {problem ? (
        <p className="boot__problem" role="alert">
          {problem}
        </p>
      ) : null}
      <button
        type="button"
        className="linkish boot__report"
        onClick={() => onReport({ kind: 'daemon', what: kind === 'workspace' ? 'The workspace would not open' : 'The workspace did not start', message: message ?? copy.what })}
      >
        Still stuck? Send a report
      </button>
    </div>
  );
}
