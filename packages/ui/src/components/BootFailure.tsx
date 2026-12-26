import { useState, type ReactNode } from 'react';
import type { ReportContext } from '@harness/core';
import { bootDetails, windowSystem } from '../lib/bootDetails.js';
import { copyText } from '../lib/clipboard.js';
import { restartDaemon, shellDaemonInfo } from '../lib/platform.js';
import { useInShell } from './DaemonWhy.js';
import { Btn } from '../desktop/parts.js';
import { Recovery } from '../desktop/shell/Starting.js';
import { CornerButtons } from './TitleBar.js';
import uiPackage from '../../package.json';

/*
 * A start that failed, as something a person can act on (approved design,
 * 2026-12-15): what happened in one line, that nothing is lost, and the way
 * out -- Start Again, which really restarts the background service
 * (the shell's `restart_daemon`), then reloads the window for its new token.
 * Copy What Happened is the cleaned text to paste anywhere; Send a Report
 * opens the report dialog, whose Send is the only thing that sends.
 *
 * Two cases. `unreachable`: nothing answered. `workspace`: the service is
 * running and said it could not open the workspace (`message` is what it
 * said). Outside the desktop app there is nothing to restart, so the button
 * reconnects instead.
 */

export type BootFailureKind = 'unreachable' | 'workspace';

export const BOOT_FAILURE_COPY: Record<BootFailureKind, { title: string; lead: string; what: string }> = {
  unreachable: {
    title: 'LobstackOS didn’t start',
    lead: 'The part that runs your agents isn’t answering. Starting it again usually fixes this',
    what: 'The window could not reach the background service.',
  },
  workspace: {
    title: 'LobstackOS couldn’t open your workspace',
    lead: 'Start it again, and if it happens once more, send a report',
    what: 'The background service is running, but it could not open the workspace.',
  },
};

export function BootFailure({
  kind,
  message = null,
  url,
  onRetry,
  onReport,
  children,
}: {
  kind: BootFailureKind;
  /** What the service said, for `workspace`. */
  message?: string | null;
  url: string;
  /** Reconnect without restarting (a browser tab, which has nothing to restart). */
  onRetry: () => void;
  onReport: (context: ReportContext) => void;
  /** The report, once it is being written. */
  children?: ReactNode;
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
    <Recovery
      title={copy.title}
      line={problem ?? copy.lead}
      said={message}
      safe={[
        ['check', 'Your files, agents and receipts are safe'],
        ['check', 'Nothing has been deleted'],
        ['lock', 'What went wrong stays here unless you send it'],
      ]}
      ways={[
        { name: restarting ? 'Starting Again…' : 'Start Again', note: inShell ? 'Restarts the part that runs your agents. A few seconds' : 'Looks for it once more', i: 'restart', busy: restarting, run: () => void restart() },
        { name: copied ? 'Copied' : 'Copy What Happened', note: 'To paste to somebody who can help. No keys, names or addresses', i: 'copy', run: () => void copyDetails() },
        { name: 'Send a Report', note: 'You read it first, and nothing goes until you press Send', i: 'flag', run: () => onReport({ kind: 'daemon', what: kind === 'workspace' ? 'The workspace would not open' : 'The workspace did not start', message: message ?? copy.what }) },
      ]}
      foot={
        <>
          <span>{inShell ? 'Agents work again as soon as it starts' : 'This page looks for LobstackOS on this computer'}</span>
          <Btn onClick={onRetry}>Try to Start Normally</Btn>
        </>
      }
      corner={<CornerButtons />}
    >
      {children}
    </Recovery>
  );
}
